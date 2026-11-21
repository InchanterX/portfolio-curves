from bisect import bisect_left
from decimal import Decimal, localcontext


def calculate(points, buckets, methodology, scenarios):
    """Calculate 19 base points and scenario shocks using the supplied formulas."""
    with localcontext() as context:
        context.prec = 40
        points = sorted(points, key=lambda row: row[1])
        tenors = [p[1] for p in points]
        x, parallel, short, long, floors = methodology
        if (not points or len(set(tenors)) != len(points) or x <= 0
                or any(t <= 0 or not t.is_finite() for t in tenors)
                or any(not p[2].is_finite() for p in points)
                or any(v < 0 or not v.is_finite() for v in (parallel, short, long))):
            raise ValueError('Invalid input curve or methodology')
        if len(buckets) != 19 or len(scenarios) != 7:
            raise ValueError('Incomplete grid or scenario definitions')
        base, stress = [], []
        for number, t in buckets:
            pos = bisect_left(tenors, t)
            if pos < len(points) and tenors[pos] == t:
                n, _, rate = points[pos]
                kind, sources = 'known', [(n, Decimal(1))]
            elif pos == 0 or pos == len(points):
                n, _, rate = points[0 if pos == 0 else -1]
                kind = 'nearest' if pos == 0 else 'extrapolated'
                sources = [(n, Decimal(1))]
            else:
                n0, t0, y0 = points[pos - 1]
                n1, t1, y1 = points[pos]
                weight = (t - t0) / (t1 - t0)
                rate = y0 + (y1 - y0) * weight
                kind, sources = 'interpolated', [(n0, 1 - weight), (n1, weight)]
            decay = (-t / x).exp()
            floor = Decimal(str(floors[str(number)]))
            base.append((number, rate, kind, decay, floor, sources))
            for scenario_id, kind, params in scenarios:
                if kind == 'base':
                    shift = Decimal(0)
                elif kind == 'parallel_up':
                    shift = parallel
                elif kind == 'parallel_down':
                    shift = -parallel
                elif kind == 'short_up':
                    shift = short * decay
                elif kind == 'short_down':
                    shift = -short * decay
                elif kind == 'steepener':
                    shift = (-Decimal(str(params['short_weight'])) * short * decay
                             + Decimal(str(params['long_weight'])) * long * (1 - decay))
                elif kind == 'flattener':
                    shift = (Decimal(str(params['short_weight'])) * short * decay
                             - Decimal(str(params['long_weight'])) * long * (1 - decay))
                else:
                    raise ValueError('Unknown scenario')
                before = rate + shift
                result = max(before, min(rate, floor)) if shift < 0 else before
                stress.append((scenario_id, number, shift, before, result))
        return base, stress
