module stats;

import std.algorithm : sort;
import std.math : isFinite;

double medianDouble(double[] values)
{
    double[] xs;
    foreach (v; values)
        if (v.isFinite)
            xs ~= v;
    if (xs.length == 0)
        return double.nan;
    xs.sort();
    size_t mid = xs.length / 2;
    if (xs.length % 2)
        return xs[mid];
    return (xs[mid - 1] + xs[mid]) / 2.0;
}

long medianLong(long[] values)
{
    if (values.length == 0)
        return 0;
    long[] xs = values.dup;
    xs.sort();
    return xs[xs.length / 2];
}

double meanDouble(const double[] values)
{
    if (values.length == 0)
        return double.nan;
    double sum = 0;
    foreach (v; values)
        sum += v;
    return sum / values.length;
}
