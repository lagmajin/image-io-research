module stats;

import std.algorithm : sort;
import std.math : isFinite;

struct Summary
{
    int samples;
    double medianMs;
    double minMs;
    double meanMs;
    double maxMs;
    double p95Ms;
}

Summary summarize(double[] values)
{
    double[] xs;
    foreach (v; values)
        if (v.isFinite)
            xs ~= v;
    xs.sort();
    if (xs.length == 0)
        return Summary();

    double sum = 0;
    foreach (v; xs)
        sum += v;
    double mean = sum / xs.length;

    double percentile(double p)
    {
        if (xs.length == 1)
            return xs[0];
        double pos = (xs.length - 1) * p;
        size_t base = cast(size_t) pos;
        double frac = pos - base;
        double a = xs[base];
        double b = xs[base + 1 < xs.length ? base + 1 : base];
        return a + (b - a) * frac;
    }

    return Summary(
        cast(int) xs.length,
        percentile(0.50),
        xs[0],
        mean,
        xs[$ - 1],
        percentile(0.95),
    );
}

double throughputMiBps(long bytes, double medianMs)
{
    if (medianMs <= 0)
        return 0;
    return (cast(double) bytes / (1024.0 * 1024.0)) / (medianMs / 1000.0);
}

double round3(double v)
{
    import std.math : round;

    return v == v ? round(v * 1000.0) / 1000.0 : v;
}
