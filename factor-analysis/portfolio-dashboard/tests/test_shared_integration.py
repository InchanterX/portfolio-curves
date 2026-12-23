import unittest
from datetime import date
from math import fsum

from factor_analysis.portfolio_metrics import analyze
from factor_analysis.portfolio_data import validate
from factor_analysis.shared_curves import alternative_demo, with_mart_curves


class SharedIntegrationTests(unittest.TestCase):
    def setUp(self):
        self.raw = alternative_demo(2412)
        self.dataset = validate(self.raw, "test")
        self.a, self.b = self.dataset.dates

    def test_composition_and_repayments_reconcile_both_ways(self):
        for a, b, sign in ((self.a, self.b, 1), (self.b, self.a, -1)):
            c = analyze(self.dataset, a, b, 75.5)["comparison"]
            x = c["composition"]
            r = x["repayment"]
            self.assertTrue(r["prepayment_observed"])
            self.assertLess(sign * r["prepayment_pv"], 0)
            self.assertAlmostEqual(fsum(r[key] for key in
                ("scheduled_principal_pv", "prepayment_pv", "other_expired_pv")),
                c["components"]["payments"], places=6)
            self.assertAlmostEqual(r["closure_pv"], c["components"]["exited" if sign == 1 else "new"])
            self.assertAlmostEqual(fsum(g["contribution"] for g in x["new_groups"]),
                                   c["components"]["new" if sign == 1 else "exited"])
            self.assertAlmostEqual(fsum(c["components"].values()), c["delta"])
            active = [d for d in self.dataset.deals[a].values() if d["status"] == "active"]
            weights = sum(d["outstanding"] for d in active)
            self.assertAlmostEqual(x["a"]["weighted_rate"],
                                   sum(d["outstanding"] * d["annual_rate"] for d in active) / weights)
            self.assertAlmostEqual(x["a"]["weighted_years"], sum(
                d["outstanding"] * (date.fromisoformat(d["maturity"]) - a).days / 365
                for d in active) / weights)
        self.assertLess(analyze(self.dataset, self.a, self.b, 75.5)["parallel_shift"]["delta"], 0)
        self.assertEqual(analyze(self.dataset, self.a, self.b, 0)["parallel_shift"]["delta"], 0)

    def test_mart_units_and_snapshot_coverage(self):
        points = [(day, i, 1, i, n / 4, 12.5)
                  for i, day in enumerate((self.a, self.b), 1) for n in range(1, 20)]
        result = with_mart_curves(self.raw, points)
        self.assertEqual(result.curves[self.a]["rates"], [0.125] * 19)
        self.assertEqual(result.curves[self.b]["curve_run_id"], "2")
        self.assertTrue(analyze(result, self.a, self.b)["comparison"]["complete"])
        with self.assertRaises(ValueError):
            with_mart_curves(self.raw, points[:-1])
