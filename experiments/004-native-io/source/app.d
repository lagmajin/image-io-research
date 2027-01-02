module app;

// Experiment 004 — native Windows IO in D (no C++).
//
// Groups:
//   chunk-write / chunk-read : synchronous WriteFile/ReadFile chunk sweep
//   direct-write/direct-read : FILE_FLAG_NO_BUFFERING with page-aligned buffers
//   durability               : buffered vs fsync-per-file vs fsync-batch
//   iocp-write / iocp-read   : overlapped IO + IOCP with a sliding in-flight window
//
// Build: dub build --build=release ; run build/exp-004-native-io.exe [--smoke]

version (Windows):

import core.sys.windows.winbase;
import core.sys.windows.winnt;
import core.sys.windows.winerror;
import core.stdc.string : memset;

import std.conv : to;
import std.datetime : MonoTime;
import std.file : exists, mkdirRecurse, write;
import std.format : format;
import std.json : JSONValue;
import std.parallelism : totalCPUs;
import std.path : buildPath;
import std.stdio : stderr, writeln;
import std.utf : toUTF16z;

import stats;

enum EXPERIMENT = "004-native-io";
enum SCHEMA = "image-io-research/bench-result/v1";
enum string PLATFORM = "windows";
enum string ARCH = "x86_64";

struct Args
{
    bool smoke = false;
    bool save = true;
    int totalMB = 64;
    int iterations = 5;
    int warmup = 1;
    int fileCount = 64;
    int durFiles = 32;
    int[] chunkKBs = [4, 16, 64, 256, 1024, 4096];
    int[] directKBs = [4, 64, 256, 1024];
    int[] levels = [1, 4, 8, 16];
    string outDir;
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
        case "--total-mb":
            a.totalMB = next().to!int;
            break;
        case "--iterations":
            a.iterations = next().to!int;
            break;
        case "--file-count":
            a.fileCount = next().to!int;
            break;
        case "--dur-files":
            a.durFiles = next().to!int;
            break;
        case "--out-dir":
            a.outDir = next();
            break;
        case "--results":
            a.resultsDir = next();
            break;
        case "--help":
        case "-h":
            writeln("004 native D IO: --smoke --no-save --total-mb N --iterations N --file-count N");
            break;
        default:
            throw new Exception("Unknown argument: " ~ arg);
        }
    }

    if (a.smoke)
    {
        a.save = false;
        a.totalMB = 4;
        a.iterations = 1;
        a.warmup = 1;
        a.fileCount = 8;
        a.durFiles = 8;
        a.chunkKBs = [16, 256, 1024];
        a.directKBs = [16, 256];
        a.levels = [1, 4];
    }
    return a;
}

long totalBytes(const Args a)
{
    return cast(long) a.totalMB * 1024 * 1024;
}

double elapsedMs(MonoTime start)
{
    return (MonoTime.currTime - start).total!"usecs" / 1000.0;
}

double timeOp(void delegate() op)
{
    MonoTime t = MonoTime.currTime;
    op();
    return elapsedMs(t);
}

double[] measure(int warmup, int iterations, void delegate() op)
{
    foreach (w; 0 .. warmup)
        op();
    double[] runs;
    foreach (i; 0 .. iterations)
        runs ~= timeOp(op);
    return runs;
}

void checkWin(BOOL ok, string what)
{
    if (!ok)
        throw new Exception(what ~ " failed, GetLastError=" ~ GetLastError().to!string);
}

HANDLE openWrite(string path, DWORD flags)
{
    HANDLE h = CreateFileW(toUTF16z(path), GENERIC_WRITE, 0, null,
        CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL | flags, null);
    if (h == INVALID_HANDLE_VALUE)
        throw new Exception("CreateFileW(write) failed: " ~ path ~ " err=" ~ GetLastError().to!string);
    return h;
}

HANDLE openRead(string path, DWORD flags)
{
    HANDLE h = CreateFileW(toUTF16z(path), GENERIC_READ, FILE_SHARE_READ, null,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL | flags, null);
    if (h == INVALID_HANDLE_VALUE)
        throw new Exception("CreateFileW(read) failed: " ~ path ~ " err=" ~ GetLastError().to!string);
    return h;
}

void writeAll(HANDLE h, const ubyte[] data)
{
    size_t off = 0;
    while (off < data.length)
    {
        DWORD n = 0;
        DWORD want = cast(DWORD) Math_min(data.length - off, 1u << 30);
        BOOL ok = WriteFile(h, data.ptr + off, want, &n, null);
        checkWin(ok, "WriteFile");
        if (n == 0)
            throw new Exception("WriteFile wrote 0 bytes");
        off += n;
    }
}

size_t Math_min(size_t a, size_t b)
{
    return a < b ? a : b;
}

// --- Chunked synchronous IO -------------------------------------------------

void writeChunked(string path, const ubyte[] data, int chunkBytes, bool direct, bool flush)
{
    DWORD flags = direct ? FILE_FLAG_NO_BUFFERING : 0;
    HANDLE h = openWrite(path, flags);
    scope (exit)
        CloseHandle(h);

    ubyte* raw;
    ubyte[] gcBuf;
    if (direct)
    {
        raw = cast(ubyte*) VirtualAlloc(null, chunkBytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        if (!raw)
            throw new Exception("VirtualAlloc failed");
        memset(raw, 0xAB, chunkBytes);
    }
    else
    {
        gcBuf = new ubyte[chunkBytes];
        memset(gcBuf.ptr, 0xAB, chunkBytes);
        raw = gcBuf.ptr;
    }
    // Function-scope cleanup: a scope(exit) inside the if-block would free
    // the buffer before the write loop runs.
    scope (exit)
        if (direct && raw !is null)
            VirtualFree(raw, 0, MEM_RELEASE);

    long off = 0;
    while (off < data.length)
    {
        DWORD n = 0;
        BOOL ok = WriteFile(h, raw, cast(DWORD) chunkBytes, &n, null);
        if (!ok)
            throw new Exception(format(
                "WriteFile(chunk) path=%s direct=%s chunk=%d ptrMod4096=%d err=%d",
                path, direct, chunkBytes, cast(size_t) raw % 4096, GetLastError()));
        if (n != chunkBytes)
            throw new Exception("short chunk write");
        off += chunkBytes;
    }
    if (flush)
        checkWin(FlushFileBuffers(h), "FlushFileBuffers");
}

long readChunked(string path, int chunkBytes, bool direct, long expected)
{
    DWORD flags = direct ? FILE_FLAG_NO_BUFFERING : 0;
    HANDLE h = openRead(path, flags);
    scope (exit)
        CloseHandle(h);

    ubyte* raw;
    ubyte[] gcBuf;
    if (direct)
    {
        raw = cast(ubyte*) VirtualAlloc(null, chunkBytes, MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
        if (!raw)
            throw new Exception("VirtualAlloc failed");
    }
    else
    {
        gcBuf = new ubyte[chunkBytes];
        raw = gcBuf.ptr;
    }
    scope (exit)
        if (direct && raw !is null)
            VirtualFree(raw, 0, MEM_RELEASE);

    long total = 0;
    while (true)
    {
        DWORD n = 0;
        BOOL ok = ReadFile(h, raw, cast(DWORD) chunkBytes, &n, null);
        checkWin(ok, "ReadFile");
        if (n == 0)
            break;
        total += n;
    }
    if (total != expected)
        throw new Exception(format("read bytes mismatch: %s vs %s", total, expected));
    return total;
}

// --- Result model ------------------------------------------------------------

struct Scn
{
    string id;
    string label;
    string group;
    long bytes;
    double[] runs;
    Summary stats;
    string detail;
    int chunkKB = -1;
    int concurrency = -1;
    string policy;
}

Scn makeScn(string id, string label, string group, long bytes, double[] runs,
    string detail, int chunkKB = -1, int concurrency = -1, string policy = "")
{
    Scn s;
    s.id = id;
    s.label = label;
    s.group = group;
    s.bytes = bytes;
    s.runs = runs;
    s.stats = summarize(runs);
    s.detail = detail;
    s.chunkKB = chunkKB;
    s.concurrency = concurrency;
    s.policy = policy;
    return s;
}

Scn[] chunkGroup(string dir, const Args args, const ubyte[] source)
{
    Scn[] out_;
    string sourcePath = buildPath(dir, "chunk-source.bin");
    writeChunked(sourcePath, source, 1024 * 1024, false, false);

    foreach (kb; args.chunkKBs)
    {
        int chunk = kb * 1024;
        string wpath = buildPath(dir, format("write-%dKiB.bin", kb));
        double[] wr = measure(args.warmup, args.iterations, {
            writeChunked(wpath, source, chunk, false, false);
        });
        out_ ~= makeScn(format("chunk-write-%dKiB", kb),
            format("synchronous buffered WriteFile, %d KiB chunks", kb),
            "chunk-write", source.length, wr, format("%d KiB", kb), kb);

        double[] rr = measure(args.warmup, args.iterations, {
            readChunked(sourcePath, chunk, false, source.length);
        });
        out_ ~= makeScn(format("chunk-read-%dKiB", kb),
            format("synchronous buffered ReadFile, %d KiB chunks", kb),
            "chunk-read", source.length, rr, format("%d KiB", kb), kb);
    }

    foreach (kb; args.directKBs)
    {
        int chunk = kb * 1024;
        if (source.length % chunk != 0)
            continue;

        string dwpath = buildPath(dir, format("direct-write-%dKiB.bin", kb));
        double[] dw = measure(args.warmup, args.iterations, {
            writeChunked(dwpath, source, chunk, true, false);
        });
        out_ ~= makeScn(format("direct-write-%dKiB", kb),
            format("FILE_FLAG_NO_BUFFERING write, %d KiB aligned", kb),
            "direct-write", source.length, dw, format("%d KiB direct", kb), kb);

        double[] dr = measure(args.warmup, args.iterations, {
            readChunked(sourcePath, chunk, true, source.length);
        });
        out_ ~= makeScn(format("direct-read-%dKiB", kb),
            format("FILE_FLAG_NO_BUFFERING read, %d KiB aligned", kb),
            "direct-read", source.length, dr, format("%d KiB direct", kb), kb);
    }
    return out_;
}

// --- Durability ---------------------------------------------------------------

Scn[] durabilityGroup(string dir, const Args args)
{
    Scn[] out_;
    int n = args.durFiles;
    long total = totalBytes(args);
    int each = cast(int)(total / n);
    ubyte[] payload = new ubyte[each];
    memset(payload.ptr, 0x5C, each);

    string[] paths;
    foreach (i; 0 .. n)
        paths ~= buildPath(dir, format("dur-%03d.bin", i));

    double[] buffered = measure(args.warmup, args.iterations, {
        foreach (p; paths)
        {
            HANDLE h = openWrite(p, 0);
            writeAll(h, payload);
            CloseHandle(h);
        }
    });
    out_ ~= makeScn("durability-buffered", "buffered writes, no flush",
        "durability", each * n, buffered, "buffered", -1, -1, "buffered");

    double[] eachFsync = measure(args.warmup, args.iterations, {
        foreach (p; paths)
        {
            HANDLE h = openWrite(p, 0);
            writeAll(h, payload);
            checkWin(FlushFileBuffers(h), "FlushFileBuffers(each)");
            CloseHandle(h);
        }
    });
    out_ ~= makeScn("durability-fsync-each", "FlushFileBuffers per file",
        "durability", each * n, eachFsync, "fsync each", -1, -1, "fsync-per-file");

    double[] batchFsync = measure(args.warmup, args.iterations, {
        HANDLE[] hs;
        hs.reserve(n);
        foreach (p; paths)
        {
            HANDLE h = openWrite(p, 0);
            writeAll(h, payload);
            hs ~= h;
        }
        foreach (h; hs)
            checkWin(FlushFileBuffers(h), "FlushFileBuffers(batch)");
        foreach (h; hs)
            CloseHandle(h);
    });
    out_ ~= makeScn("durability-fsync-batch", "write all, then flush all handles",
        "durability", each * n, batchFsync, "fsync batch", -1, -1, "fsync-batch");

    return out_;
}

// --- IOCP overlapped batch ----------------------------------------------------

struct IoCtx
{
    OVERLAPPED ov; // must be first for cast(OVERLAPPED* -> IoCtx*)
    int index;
    HANDLE file;
    ubyte[] payload;
    bool direct;
    ubyte* directBase; // VirtualAlloc base when direct (freed by the group)
}

void issueIo(ref IoCtx ctx, bool write)
{
    ctx.ov = OVERLAPPED.init;
    DWORD xfer = 0;
    BOOL ok;
    if (write)
        ok = WriteFile(ctx.file, ctx.payload.ptr, cast(DWORD) ctx.payload.length,
            &xfer, &ctx.ov);
    else
        ok = ReadFile(ctx.file, ctx.payload.ptr, cast(DWORD) ctx.payload.length,
            &xfer, &ctx.ov);

    if (!ok)
    {
        DWORD e = GetLastError();
        if (e != ERROR_IO_PENDING)
            throw new Exception("overlapped IO failed err=" ~ e.to!string);
    }
}

void runIocpBatch(HANDLE iocp, IoCtx[] ctxs, int concurrency, bool write)
{
    int n = cast(int) ctxs.length;
    int next = 0;
    int completed = 0;

    int initial = concurrency < n ? concurrency : n;
    foreach (i; 0 .. initial)
    {
        issueIo(ctxs[i], write);
        next++;
    }

    while (completed < n)
    {
        DWORD bytes = 0;
        ULONG_PTR key = 0;
        OVERLAPPED* pov = null;
        BOOL ok = GetQueuedCompletionStatus(iocp, &bytes, &key, &pov, INFINITE);
        if (pov is null)
            throw new Exception("GetQueuedCompletionStatus failed err=" ~ GetLastError().to!string);
        if (!ok)
            throw new Exception("overlapped request failed err=" ~ GetLastError().to!string);

        IoCtx* ctx = cast(IoCtx*) pov;
        completed++;
        if (next < n)
        {
            issueIo(ctxs[next], write);
            next++;
        }
    }
}

Scn[] iocpGroup(string rootDir, const Args args, bool write, bool direct)
{
    Scn[] out_;
    int n = args.fileCount;
    int each = cast(int)(totalBytes(args) / n);
    // Direct IO requires sector-multiple request sizes; the batch split is
    // powers of two (full 1 MiB, smoke 0.5 MiB), so this always holds.
    if (direct && each % 4096 != 0)
        throw new Exception("direct IOCP batch size is not a 4 KiB multiple");

    string kind = (direct ? "iocp-direct-" : "iocp-") ~ (write ? "write" : "read");
    // Buffered and direct reads can share the same pre-created seed files.
    string dir = buildPath(rootDir, write ? kind : "iocp-read");
    mkdirRecurse(dir);

    // For reads, pre-create the data files once (untimed setup).
    if (!write)
    {
        ubyte[] seed = new ubyte[each];
        memset(seed.ptr, 0x71, each);
        foreach (i; 0 .. n)
        {
            string p = buildPath(dir, format("batch-%03d.bin", i));
            if (!exists(p))
            {
                HANDLE sh = openWrite(p, 0);
                writeAll(sh, seed);
                CloseHandle(sh);
            }
        }
    }

    HANDLE iocp = CreateIoCompletionPort(INVALID_HANDLE_VALUE, null, 0, 0);
    if (!iocp)
        throw new Exception("CreateIoCompletionPort failed");
    scope (exit)
        CloseHandle(iocp);

    IoCtx[] ctxs = new IoCtx[n];
    HANDLE[] handles;
    handles.reserve(n);

    foreach (i; 0 .. n)
    {
        string p = buildPath(dir, format("batch-%03d.bin", i));
        DWORD openFlags = FILE_FLAG_OVERLAPPED | (direct ? FILE_FLAG_NO_BUFFERING : 0);
        HANDLE h;
        if (write)
            h = openWrite(p, openFlags);
        else
            h = openRead(p, openFlags);
        handles ~= h;

        HANDLE bound = CreateIoCompletionPort(h, iocp, 0, 0);
        if (!bound)
            throw new Exception("bind file to IOCP failed");

        ubyte[] payload;
        ubyte* directBase = null;
        if (direct)
        {
            directBase = cast(ubyte*) VirtualAlloc(null, each,
                MEM_COMMIT | MEM_RESERVE, PAGE_READWRITE);
            if (!directBase)
                throw new Exception("VirtualAlloc(IOCP direct buffer) failed");
            payload = directBase[0 .. each];
        }
        else
        {
            payload = new ubyte[each];
        }
        if (write)
            memset(payload.ptr, 0x6D, each);

        ctxs[i].index = i;
        ctxs[i].file = h;
        ctxs[i].payload = payload;
        ctxs[i].direct = direct;
        ctxs[i].directBase = directBase;
    }
    scope (exit)
    {
        foreach (h; handles)
            CloseHandle(h);
        foreach (ref ctx; ctxs)
            if (ctx.directBase !is null)
                VirtualFree(ctx.directBase, 0, MEM_RELEASE);
    }

    foreach (c; args.levels)
    {
        int conc = c > n ? n : c;
        double[] runs = measure(args.warmup, args.iterations, {
            runIocpBatch(iocp, ctxs, conc, write);
        });
        string id = format("%s-c%d", kind, c);
        string mode = direct ? "DIRECT " : "";
        out_ ~= makeScn(id,
            format("IOCP overlapped %s%s, window %d on %d files",
                mode, write ? "write" : "read", conc, n),
            kind, cast(long) each * n, runs,
            format("%swindow=%d", direct ? "direct, " : "", conc), -1, conc);
    }
    return out_;
}

// --- Main --------------------------------------------------------------------

void main(string[] argv)
{
    Args args = parseArgs(argv);
    long bytes = totalBytes(args);

    string runtimeDir = args.outDir;
    if (runtimeDir.length == 0)
    {
        string candidate1 = buildPath("..", "..", "data", "runtime", EXPERIMENT);
        string candidate2 = buildPath("data", "runtime", EXPERIMENT);
        runtimeDir = exists(buildPath("..", "..", "data")) ? candidate1 : candidate2;
    }
    string chunkDir = buildPath(runtimeDir, "chunk");
    string durDir = buildPath(runtimeDir, "durability");
    mkdirRecurse(chunkDir);
    mkdirRecurse(durDir);
    mkdirRecurse(args.resultsDir);

    ubyte[] source = new ubyte[cast(size_t) bytes];
    memset(source.ptr, 0x9E, source.length);

    stderr.writeln("[004] chunk group...");
    Scn[] scenarios = chunkGroup(chunkDir, args, source);
    stderr.writeln("[004] durability group...");
    scenarios ~= durabilityGroup(durDir, args);
    stderr.writeln("[004] IOCP buffered write group...");
    scenarios ~= iocpGroup(runtimeDir, args, true, false);
    stderr.writeln("[004] IOCP buffered read group...");
    scenarios ~= iocpGroup(runtimeDir, args, false, false);
    stderr.writeln("[004] IOCP direct write group...");
    scenarios ~= iocpGroup(runtimeDir, args, true, true);
    stderr.writeln("[004] IOCP direct read group...");
    scenarios ~= iocpGroup(runtimeDir, args, false, true);

    string finishedAt = timestampIso();

    JSONValue[string] envAa;
    envAa["runtime"] = JSONValue("dmd/native");
    envAa["compilerVersion"] = JSONValue(__VERSION__.to!string);
    envAa["platform"] = JSONValue(PLATFORM);
    envAa["arch"] = JSONValue(ARCH);
    envAa["cpuLogicalCores"] = JSONValue(cast(long) totalCPUs);
    envAa["ioBackend"] = JSONValue("Win32 synchronous WriteFile/ReadFile, FILE_FLAG_NO_BUFFERING, FlushFileBuffers, IOCP overlapped");
    envAa["cpuModel"] = JSONValue(environmentGet("PROCESSOR_IDENTIFIER"));

    JSONValue[string] paramsAa;
    paramsAa["totalMB"] = JSONValue(cast(long) args.totalMB);
    paramsAa["iterations"] = JSONValue(cast(long) args.iterations);
    paramsAa["warmup"] = JSONValue(cast(long) args.warmup);
    paramsAa["fileCount"] = JSONValue(cast(long) args.fileCount);
    paramsAa["durFiles"] = JSONValue(cast(long) args.durFiles);
    paramsAa["chunkKBs"] = args.chunkKBs.toJsonLongArray();
    paramsAa["directKBs"] = args.directKBs.toJsonLongArray();
    paramsAa["levels"] = args.levels.toJsonLongArray();

    JSONValue[string] root;
    root["schema"] = JSONValue(SCHEMA);
    root["experiment"] = JSONValue(EXPERIMENT);
    root["experimentVersion"] = JSONValue("0.1.0-d");
    root["startedAt"] = JSONValue(finishedAt);
    root["finishedAt"] = JSONValue(finishedAt);
    root["environment"] = JSONValue(envAa);
    root["parameters"] = JSONValue(paramsAa);

    JSONValue[] scenarioJson;
    foreach (s; scenarios)
    {
        JSONValue[string] o;
        o["id"] = JSONValue(s.id);
        o["label"] = JSONValue(s.label);
        o["group"] = JSONValue(s.group);
        o["bytes"] = JSONValue(s.bytes);
        o["detail"] = JSONValue(s.detail);
        o["chunkKB"] = JSONValue(cast(long) s.chunkKB);
        o["concurrency"] = JSONValue(cast(long) s.concurrency);
        o["policy"] = JSONValue(s.policy);

        JSONValue[] runJson;
        foreach (r; s.runs)
        {
            JSONValue[string] ro;
            ro["ms"] = JSONValue(round3(r));
            ro["bytes"] = JSONValue(s.bytes);
            runJson ~= JSONValue(ro);
        }
        o["runs"] = JSONValue(runJson);

        JSONValue[string] st;
        st["samples"] = JSONValue(cast(long) s.stats.samples);
        st["medianMs"] = JSONValue(round3(s.stats.medianMs));
        st["minMs"] = JSONValue(round3(s.stats.minMs));
        st["meanMs"] = JSONValue(round3(s.stats.meanMs));
        st["maxMs"] = JSONValue(round3(s.stats.maxMs));
        st["p95Ms"] = JSONValue(round3(s.stats.p95Ms));
        o["stats"] = JSONValue(st);

        scenarioJson ~= JSONValue(o);
    }
    root["scenarios"] = JSONValue(scenarioJson);
    root["skipped"] = JSONValue(JSONValue[].init);

    JSONValue rootValue = JSONValue(root);
    string md = buildMarkdown(scenarios, args);

    if (args.save)
    {
        string base = format("%s-%s-%s", EXPERIMENT, PLATFORM, ARCH);
        write(buildPath(args.resultsDir, base ~ ".json"), rootValue.toPrettyString());
        write(buildPath(args.resultsDir, base ~ ".md"), md);
        stderr.writeln("[004] saved ", base, ".json/.md");
    }
    writeln(md);
}

string environmentGet(string key)
{
    import std.process : environment;

    return environment.get(key, "unknown");
}

JSONValue toJsonLongArray(int[] values)
{
    JSONValue[] arr;
    foreach (v; values)
        arr ~= JSONValue(cast(long) v);
    return JSONValue(arr);
}

string timestampIso()
{
    import std.datetime.systime : Clock;

    return Clock.currTime().toISOString();
}

string buildMarkdown(Scn[] scenarios, const Args args)
{
    string m;
    m ~= "# Experiment 004 — native D / Win32 IO sweep\n\n";
    m ~= "Generated (local timestamp): " ~ timestampIso() ~ "  \n";
    m ~= "Runtime: native D (dmd " ~ __VERSION__.to!string ~ ") on Windows x86_64  \n";
    m ~= "Payload: " ~ args.totalMB.to!string ~ " MiB per scenario; " ~
        args.iterations.to!string ~ " measured (+ " ~ args.warmup.to!string ~ " warm-up)  \n";
    m ~= "Backend: synchronous WriteFile/ReadFile, FILE_FLAG_NO_BUFFERING, FlushFileBuffers, IOCP overlapped.\n\n";

    string[] groupOrder = [
        "chunk-write", "chunk-read", "direct-write", "direct-read",
        "durability", "iocp-write", "iocp-read",
        "iocp-direct-write", "iocp-direct-read",
    ];
    string[string] titles = [
        "chunk-write": "Chunked buffered writes",
        "chunk-read": "Chunked buffered reads",
        "direct-write": "Unbuffered / direct writes (aligned)",
        "direct-read": "Unbuffered / direct reads (aligned)",
        "durability": "Durability policy (batch of files)",
        "iocp-write": "IOCP overlapped batch writes (buffered)",
        "iocp-read": "IOCP overlapped batch reads (buffered)",
        "iocp-direct-write": "IOCP overlapped DIRECT writes (aligned, queue depth)",
        "iocp-direct-read": "IOCP overlapped DIRECT reads (aligned, queue depth)",
    ];

    foreach (group; groupOrder)
    {
        Scn[] rows;
        foreach (s; scenarios)
            if (s.group == group)
                rows ~= s;
        if (rows.length == 0)
            continue;

        m ~= "## " ~ titles[group] ~ "\n\n";
        m ~= "| Scenario | Runs | Median ms | Min | Mean | p95 | MiB/s (median) | Detail |\n";
        m ~= "|---|---:|---:|---:|---:|---:|---:|---|\n";
        foreach (s; rows)
        {
            double tp = throughputMiBps(s.bytes, s.stats.medianMs);
            m ~= format("| `%s` | %d | %.2f | %.2f | %.2f | %.2f | %.0f | %s |\n",
                s.id, s.stats.samples, s.stats.medianMs, s.stats.minMs,
                s.stats.meanMs, s.stats.p95Ms, tp, s.detail);
        }
        m ~= "\n";
    }

    m ~= "## Notes\n\n";
    m ~= "- Warm page cache, local NVMe; these are software-stack numbers, not cold-device limits.\n";
    m ~= "- Direct IO uses page-aligned VirtualAlloc buffers and sector-multiple lengths.\n";
    m ~= "- IOCP scenarios keep one overlapped request per file and slide a window of N in-flight\n";
    m ~= "  requests; OVERLAPPED structs are reset per batch and files rewound to offset 0.\n";
    m ~= "- Compare with Node/libuv results in experiments/005 and the methodology in docs/.\n\n";
    return m;
}
