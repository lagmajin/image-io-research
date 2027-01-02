module app;

import std.algorithm : sort;
import std.conv : to;
import std.datetime : MonoTime;
import std.digest : toHexString;
import std.digest.sha : sha256Of;
import std.file : exists, mkdirRecurse, read, write;
import std.format : format;
import std.json : JSONValue, parseJSON;
import std.parallelism : totalCPUs;
import std.path : buildPath;
import std.process : environment;
import std.stdio : stderr, writeln;
import std.string : strip, toLower;

import gamut;
import gamut.codecs.stb_image_write;

import stats;

enum EXPERIMENT = "003-native-codec";
enum SCHEMA = "image-io-research/bench-result/v1";
enum string PLATFORM = () {
    version (Windows)
        return "windows";
    version (linux)
        return "linux";
    version (OSX)
        return "macos";
    return "unknown";
}();
enum string ARCH = () {
    version (X86_64)
        return "x86_64";
    version (X86)
        return "x86";
    version (AArch64)
        return "arm64";
    return "unknown";
}();

struct Args
{
    bool smoke = false;
    bool save = true;
    int images = -1;
    string corpusDir;
    string resultsDir = "results";
}

Args parseArgs(string[] argv)
{
    Args a;
    for (size_t i = 1; i < argv.length; i++)
    {
        string arg = argv[i];
        string next()
        {
            i++;
            return argv[i];
        }

        switch (arg)
        {
        case "--smoke":
            a.smoke = true;
            break;
        case "--no-save":
            a.save = false;
            break;
        case "--images":
            a.images = next().to!int;
            break;
        case "--corpus":
            a.corpusDir = next();
            break;
        case "--results":
            a.resultsDir = next();
            break;
        case "--help":
        case "-h":
            writeln("003 native D codec benchmark: --smoke --no-save --images N --corpus DIR --results DIR");
            break;
        default:
            throw new Exception("Unknown argument: " ~ arg);
        }
    }
    if (a.smoke)
    {
        a.save = false;
        if (a.images < 0)
            a.images = 2;
    }
    return a;
}

struct RgbImage
{
    string name;
    int width;
    int height;
    ubyte[] rgb; // tightly packed RGB
    long sourceBytes;
}

struct Setting
{
    string id;
    string format;
    bool lossless;
    int quality;
    string engine;
}

struct Row
{
    string image;
    string setting;
    string format;
    bool lossless;
    int width;
    int height;
    long bytes;
    double encodeMs;
    double decodeMs;
    double psnrDb; // NaN when lossless/identical
    bool identical;
}

struct Agg
{
    string id;
    string format;
    bool lossless;
    string engine;
    int images;
    long totalBytes;
    long medianBytes;
    double medianBpp;
    double medianEncodeMs;
    double medianDecodeMs;
    double medianPsnr;
    double minPsnr;
}

// --- JPEG quality sink (callback must be nothrow @nogc) ---------------------

struct Sink
{
    ubyte* data;
    size_t length;
    size_t capacity;
}

nothrow @nogc void writeCb(void* context, const(void)* data, int size)
{
    import core.stdc.string : memcpy;

    Sink* sink = cast(Sink*) context;
    if (size <= 0 || sink.length + cast(size_t) size > sink.capacity)
        return;
    memcpy(sink.data + sink.length, data, cast(size_t) size);
    sink.length += size;
}

// --- Synthetic image (smoke / no-download CI) ------------------------------

ubyte[] makeSyntheticRgb(int w, int h, uint seed)
{
    ubyte[] rgb = new ubyte[w * h * 3];
    uint state = seed;
    uint rnd()
    {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        return state;
    }

    static ubyte clamp(int v)
    {
        if (v < 0)
            return 0;
        if (v > 255)
            return 255;
        return cast(ubyte) v;
    }

    for (int y = 0; y < h; y++)
    {
        double gy = cast(double) y / h;
        for (int x = 0; x < w; x++)
        {
            double gx = cast(double) x / w;
            int noise = cast(int)((rnd() & 31) - 16);
            size_t i = (y * w + x) * 3;
            rgb[i + 0] = clamp(cast(int)(118 + 104 * gx + 26 * sin(y * 0.021)) + noise);
            rgb[i + 1] = clamp(cast(int)(88 + 86 * gy + 22 * sin((x + y) * 0.011)) + noise);
            rgb[i + 2] = clamp(cast(int)(150 + 64 * sin((x - y) * 0.008) + 58 * gy) + noise);
        }
    }
    return rgb;
}

// std.math.sin is used above via a local import.
import std.math : sin;

ubyte[] extractRgb(ref Image img, int w, int h)
{
    ubyte[] out_ = new ubyte[w * h * 3];
    size_t off = 0;
    for (int y = 0; y < h; y++)
    {
        const(ubyte)[] row = cast(const(ubyte)[]) img.scanline(y);
        out_[off .. off + w * 3] = row[0 .. w * 3];
        off += w * 3;
    }
    return out_;
}

RgbImage[] loadKodak(string dir, int limit)
{
    string[] names;
    foreach (i; 1 .. 25)
        names ~= format("kodim%02d.png", i);

    RgbImage[] images;
    foreach (name; names)
    {
        string path = buildPath(dir, name);
        if (!exists(path))
            throw new Exception("Missing corpus image: " ~ path ~ " (run node scripts/fetch-corpus.mjs)");
        ubyte[] fileBytes = cast(ubyte[]) read(path);

        Image img;
        if (!img.loadFromFile(path))
            throw new Exception("gamut failed to decode " ~ name);
        if (!img.convertToRGB())
            throw new Exception("convertToRGB failed for " ~ name);

        int w = img.width;
        int h = img.height;
        images ~= RgbImage(name, w, h, extractRgb(img, w, h), fileBytes.length);
        if (limit > 0 && images.length >= limit)
            break;
    }
    return images;
}

RgbImage[] syntheticSet(int count)
{
    RgbImage[] images;
    foreach (i; 0 .. count)
    {
        int w = 768;
        int h = 512;
        images ~= RgbImage(format("synthetic-%02d.png", i + 1), w, h,
            makeSyntheticRgb(w, h, 20270102 + i * 104729), 0);
    }
    return images;
}

Setting[] settings()
{
    return [
        Setting("jpeg-q60-stb-d", "jpeg", false, 60, "gamut-vendored-stb-D-port"),
        Setting("jpeg-q75-stb-d", "jpeg", false, 75, "gamut-vendored-stb-D-port"),
        Setting("jpeg-q85-stb-d", "jpeg", false, 85, "gamut-vendored-stb-D-port"),
        Setting("jpeg-q95-stb-d", "jpeg", false, 95, "gamut-vendored-stb-D-port"),
        Setting("png-gamut-d", "png", true, 0, "gamut/miniz"),
        Setting("qoi-gamut-d", "qoi", true, 0, "gamut-qoi"),
    ];
}

double psnrRgb(const ubyte[] a, const ubyte[] b, out bool identical)
{
    size_t n = a.length < b.length ? a.length : b.length;
    ulong sumSq = 0;
    bool same = a.length == b.length;
    for (size_t i = 0; i < n; i++)
    {
        int d = cast(int) a[i] - cast(int) b[i];
        sumSq += d * d;
        if (d != 0)
            same = false;
    }
    identical = same && a.length == b.length;
    double mse = cast(double) sumSq / cast(double) n;
    if (mse == 0)
        return double.nan;
    return 10.0 * log10(255.0 * 255.0 / mse);
}

import std.math : log10;

ubyte[] encodeJpeg(const ubyte[] rgb, int w, int h, int quality,
    ubyte[] storage, ref Sink sink)
{
    sink.length = 0;
    sink.data = storage.ptr;
    sink.capacity = storage.length;
    int ok = stbi_write_jpg_to_func(&writeCb, &sink, w, h, 3,
        cast(const(void)*) rgb.ptr, w * 3, quality);
    if (!ok)
        throw new Exception("stb jpeg encode failed");
    return storage[0 .. sink.length].dup;
}

ubyte[] encodeGamut(ImageFormat fmt, const ubyte[] rgb, int w, int h)
{
    Image img = Image(w, h, PixelType.rgb8);
    for (int y = 0; y < h; y++)
    {
        ubyte[] row = cast(ubyte[]) img.scanline(y);
        row[0 .. w * 3] = rgb[y * w * 3 .. (y + 1) * w * 3];
    }
    return img.saveToMemory(fmt);
}

double elapsedMs(MonoTime start)
{
    return (MonoTime.currTime - start).total!"usecs" / 1000.0;
}

void verifyManifestIfPresent(string corpusDir)
{
    string[] candidates = [
        buildPath(corpusDir, "..", "..", "..", "experiments", "006-corpus-codec", "manifests", "kodak.json"),
        buildPath("experiments", "006-corpus-codec", "manifests", "kodak.json"),
        buildPath("..", "006-corpus-codec", "manifests", "kodak.json"),
    ];
    foreach (candidate; candidates)
    {
        if (!exists(candidate))
            continue;
        JSONValue manifest = parseJSON(cast(string) read(candidate));
        int checked = 0;
        foreach (f; manifest["files"].array)
        {
            string name = f["name"].str;
            string expected = f["sha256"].str;
            string path = buildPath(corpusDir, name);
            if (!exists(path))
                continue;
            string actual = toHexString(sha256Of(cast(ubyte[]) read(path))).to!string.toLower();
            if (actual != expected.toLower())
                throw new Exception("SHA-256 mismatch for " ~ name);
            checked++;
        }
        stderr.writeln("[003] verified ", checked, " hashes against ", candidate);
        return;
    }
    stderr.writeln("[003] no committed manifest found; skipping hash verification");
}

void main(string[] argv)
{
    Args args = parseArgs(argv);

    string corpusDir = args.corpusDir;
    if (corpusDir.length == 0)
    {
        string[] candidates = [
            buildPath("..", "..", "data", "corpus", "kodak"),
            buildPath("data", "corpus", "kodak"),
            buildPath("..", "data", "corpus", "kodak"),
        ];
        foreach (c; candidates)
            if (exists(c))
            {
                corpusDir = c;
                break;
            }
        if (corpusDir.length == 0 && !args.smoke)
            throw new Exception("Kodak corpus not found; pass --corpus or run node scripts/fetch-corpus.mjs");
    }

    RgbImage[] images = args.smoke
        ? syntheticSet(args.images)
        : loadKodak(corpusDir, args.images);
    if (!args.smoke)
        verifyManifestIfPresent(corpusDir);

    Setting[] settingList = settings();
    Row[] rows;
    ubyte[] jpegStorage = new ubyte[32 * 1024 * 1024];
    Sink sink;

    foreach (image; images)
    {
        foreach (setting; settingList)
        {
            ubyte[] encoded;
            double encodeMs;
            MonoTime t0;

            if (setting.format == "jpeg")
            {
                t0 = MonoTime.currTime;
                encoded = encodeJpeg(image.rgb, image.width, image.height,
                    setting.quality, jpegStorage, sink);
                encodeMs = elapsedMs(t0);
            }
            else
            {
                ImageFormat fmt = setting.format == "png" ? ImageFormat.PNG : ImageFormat.QOI;
                t0 = MonoTime.currTime;
                encoded = encodeGamut(fmt, image.rgb, image.width, image.height);
                encodeMs = elapsedMs(t0);
            }

            t0 = MonoTime.currTime;
            Image decoded;
            if (!decoded.loadFromMemory(encoded))
                throw new Exception("decode failed for " ~ image.name ~ " / " ~ setting.id);
            if (!decoded.convertToRGB())
                throw new Exception("decode convertToRGB failed");
            ubyte[] decodedRgb = extractRgb(decoded, image.width, image.height);
            double decodeMs = elapsedMs(t0);

            bool identical;
            double psnr = psnrRgb(image.rgb, decodedRgb, identical);

            rows ~= Row(image.name, setting.id, setting.format, setting.lossless,
                image.width, image.height, cast(long) encoded.length,
                encodeMs, decodeMs, psnr, identical);

            // gamut memory is gamut-allocated; release explicitly.
            if (setting.format != "jpeg")
                freeEncodedImage(encoded);
        }
        stderr.writefln("[003] done %s (%d settings)", image.name, settingList.length);
    }

    // Aggregate.
    Agg[] aggs;
    foreach (setting; settingList)
    {
        Row[] rs;
        foreach (r; rows)
            if (r.setting == setting.id)
                rs ~= r;

        long[] bytes;
        double[] bpps;
        double[] enc;
        double[] dec;
        double[] psnrs;
        long total = 0;
        foreach (r; rs)
        {
            bytes ~= r.bytes;
            bpps ~= (cast(double) r.bytes * 8.0) / (r.width * r.height);
            enc ~= r.encodeMs;
            dec ~= r.decodeMs;
            total += r.bytes;
            if (!r.identical && r.psnrDb == r.psnrDb) // finite, not NaN
                psnrs ~= r.psnrDb;
        }
        bytes.sort();
        double medPsnr = psnrs.length ? medianDouble(psnrs.dup) : double.nan;
        double minPsnr = double.nan;
        if (psnrs.length)
        {
            double mn = psnrs[0];
            foreach (p; psnrs)
                if (p < mn)
                    mn = p;
            minPsnr = mn;
        }

        aggs ~= Agg(setting.id, setting.format, setting.lossless, setting.engine,
            cast(int) rs.length, total, bytes[bytes.length / 2],
            medianDouble(bpps.dup), medianDouble(enc.dup), medianDouble(dec.dup),
            medPsnr, minPsnr);
    }

    string finishedAt = timestampIso();
    string sourceName = args.smoke ? "synthetic" : "kodak-lossless-true-color";

    JSONValue[string] envAa;
    envAa["runtime"] = JSONValue("dmd/native");
    envAa["compilerVersion"] = JSONValue(__VERSION__.to!string);
    envAa["platform"] = JSONValue(PLATFORM);
    envAa["arch"] = JSONValue(ARCH);
    envAa["cpuLogicalCores"] = JSONValue(cast(long) totalCPUs);
    envAa["cpuModel"] = JSONValue(environment.get("PROCESSOR_IDENTIFIER", "unknown"));
    envAa["imageLibrary"] = JSONValue("gamut 3.5.4 (pure D; JPEG encoder is D port of stb_image_write)");

    JSONValue[string] paramsAa;
    paramsAa["source"] = JSONValue(args.smoke ? "synthetic" : "kodak");
    paramsAa["imageCount"] = JSONValue(cast(long) images.length);
    paramsAa["iterations"] = JSONValue(1L);
    paramsAa["settingsCount"] = JSONValue(cast(long) settingList.length);

    JSONValue[string] corpusAa;
    corpusAa["source"] = JSONValue(sourceName);
    corpusAa["imageCount"] = JSONValue(cast(long) images.length);

    JSONValue[string] root;
    root["schema"] = JSONValue(SCHEMA);
    root["experiment"] = JSONValue(EXPERIMENT);
    root["experimentVersion"] = JSONValue("0.1.0-d");
    root["startedAt"] = JSONValue(finishedAt);
    root["finishedAt"] = JSONValue(finishedAt);
    root["environment"] = JSONValue(envAa);
    root["parameters"] = JSONValue(paramsAa);
    root["corpus"] = JSONValue(corpusAa);

    JSONValue[] aggJson;
    foreach (a; aggs)
    {
        JSONValue[string] o;
        o["id"] = JSONValue(a.id);
        o["format"] = JSONValue(a.format);
        o["lossless"] = JSONValue(a.lossless);
        o["engine"] = JSONValue(a.engine);
        o["images"] = JSONValue(cast(long) a.images);
        o["totalBytes"] = JSONValue(a.totalBytes);
        o["medianBytes"] = JSONValue(a.medianBytes);
        o["medianBpp"] = JSONValue(round3(a.medianBpp));
        o["medianEncodeMs"] = JSONValue(round3(a.medianEncodeMs));
        o["medianDecodeMs"] = JSONValue(round3(a.medianDecodeMs));
        o["medianPsnrDb"] = (a.medianPsnr != a.medianPsnr) ? JSONValue(null) : JSONValue(round3(a.medianPsnr));
        o["minPsnrDb"] = (a.minPsnr != a.minPsnr) ? JSONValue(null) : JSONValue(round3(a.minPsnr));
        aggJson ~= JSONValue(o);
    }
    root["aggregate"] = JSONValue(aggJson);

    JSONValue[] rowJson;
    foreach (r; rows)
    {
        JSONValue[string] o;
        o["image"] = JSONValue(r.image);
        o["setting"] = JSONValue(r.setting);
        o["format"] = JSONValue(r.format);
        o["lossless"] = JSONValue(r.lossless);
        o["width"] = JSONValue(cast(long) r.width);
        o["height"] = JSONValue(cast(long) r.height);
        o["bytes"] = JSONValue(r.bytes);
        o["encodeMs"] = JSONValue(round3(r.encodeMs));
        o["decodeMs"] = JSONValue(round3(r.decodeMs));
        o["psnrDb"] = (r.identical || r.psnrDb != r.psnrDb) ? JSONValue(null) : JSONValue(round3(r.psnrDb));
        rowJson ~= JSONValue(o);
    }
    root["rows"] = JSONValue(rowJson);
    root["skipped"] = JSONValue(JSONValue[].init);

    JSONValue rootValue = JSONValue(root);
    string md = buildMarkdown(finishedAt, sourceName, images.length, aggs);

    if (args.save)
    {
        mkdirRecurse(args.resultsDir);
        string base = format("%s-%s-%s", EXPERIMENT, PLATFORM, ARCH);
        write(buildPath(args.resultsDir, base ~ ".json"), rootValue.toPrettyString());
        write(buildPath(args.resultsDir, base ~ ".md"), md);
        stderr.writeln("[003] saved ", base, ".json/.md");
    }
    writeln(md);
}

double round3(double v)
{
    import std.math : round;

    return v == v ? round(v * 1000.0) / 1000.0 : v;
}

string timestampIso()
{
    import std.datetime.systime : Clock;

    return Clock.currTime().toISOString();
}

string buildMarkdown(string finishedAt, string sourceName, size_t imageCount, Agg[] aggs)
{
    import std.format : format;

    string m;
    m ~= "# Experiment 003 — D-native codec shootout\n\n";
    m ~= "Generated (local timestamp): " ~ finishedAt ~ "  \n";
    m ~= "Runtime: native D (dmd " ~ __VERSION__.to!string ~ ") + gamut 3.5.4  \n";
    m ~= "Corpus: " ~ sourceName ~ " (" ~ imageCount.to!string ~ " images)\n\n";

    m ~= "## Aggregate (median across images; totals summed over corpus)\n\n";
    m ~= "| Setting | Format | Lossless | Engine | Median bytes | Total bytes | bpp | Encode ms | Decode ms | PSNR median | PSNR min |\n";
    m ~= "|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|\n";
    foreach (a; aggs)
    {
        string ps = a.medianPsnr != a.medianPsnr ? "∞" : format("%.2f dB", a.medianPsnr);
        string mn = a.minPsnr != a.minPsnr ? "-" : format("%.2f", a.minPsnr);
        m ~= format("| `%s` | %s | %s | %s | %.1f KiB | %.2f MiB | %.3f | %.2f | %.2f | %s | %s |\n",
            a.id, a.format, a.lossless ? "yes" : "no", a.engine,
            a.medianBytes / 1024.0, a.totalBytes / (1024.0 * 1024),
            a.medianBpp, a.medianEncodeMs, a.medianDecodeMs, ps, mn);
    }
    m ~= "\n";
    m ~= "## Notes\n\n";
    m ~= "- Pure D pipeline: gamut decodes the source PNG and re-decodes outputs; the JPEG\n";
    m ~= "  encoder is the D translation of stb_image_write bundled in gamut (quality sweep).\n";
    m ~= "- stb JPEG applies chroma subsampling for quality <= 90; this differs from experiment\n";
    m ~= "  006's explicit 4:2:0 sharp settings, so compare PSNR/size curves, not single points.\n";
    m ~= "- No AVIF/WebP native D encoder is used here; optimized native libraries\n";
    m ~= "  (libjpeg-turbo/libavif) remain a future lane. This result is the portable D baseline.\n";
    m ~= "- Times are single-image warm in-process values; corpus medians are the headline.\n\n";
    return m;
}
