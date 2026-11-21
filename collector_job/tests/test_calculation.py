import json
import shutil
import subprocess
from decimal import Decimal
from pathlib import Path

import pytest

from curves_collector.calculation import calculate

TERMS = ['0.0028', '0.0417', '0.1667', '0.375', '0.625', '0.875', '1.25', '1.75',
         '2.5', '3.5', '4.5', '5.5', '6.5', '7.5', '8.5', '9.5', '12.5', '17.5', '25']
KINDS = ['base', 'parallel_up', 'parallel_down', 'steepener', 'flattener', 'short_up', 'short_down']
SCENARIOS = [(i, kind, {'short_weight': '0.65', 'long_weight': '0.9'} if i == 3 else
              {'short_weight': '0.8', 'long_weight': '0.6'} if i == 4 else {})
             for i, kind in enumerate(KINDS)]
BUCKETS = [(i, Decimal(t)) for i, t in enumerate(TERMS, 1)]
PARAMS = (Decimal(4), Decimal(4), Decimal(5), Decimal(3),
          {str(i): str(min(Decimal(0), Decimal('-1.5') + Decimal('0.03') * t))
           for i, t in BUCKETS})


@pytest.mark.parametrize('rates', [('12', '15', '17'), ('-2', '-1.4', '-0.2'), ('5', '5', '5')])
def test_matches_original_javascript(rates):
    if not shutil.which('node'):
        pytest.skip('Node.js required to run the supplied reference')
    points = [(1, Decimal('0.25'), Decimal(rates[0])), (2, Decimal('3.5'), Decimal(rates[1])),
              (3, Decimal('30'), Decimal(rates[2]))]
    nodes = [{'tenorYears': float(t), 'yieldPct': float(r)} for _, t, r in points]
    module = (Path(__file__).parent / 'fixtures/stress.reference.mjs').resolve().as_uri()
    js = f"import {{stressCurves}} from {json.dumps(module)}; "
    js += f"console.log(JSON.stringify(stressCurves({json.dumps(nodes)})))"
    reference = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', js], text=True))
    base, stress = calculate(points, BUCKETS, PARAMS, SCENARIOS)
    assert len(base) == 19 and len(stress) == 133
    for scenario, bucket, shift, _, value in stress:
        expected = reference[scenario * 19 + bucket - 1]
        assert abs(float(value) - expected['stressedPct']) < 1e-9
        assert abs(float(shift) - expected['shiftPp']) < 1e-9
    assert all(abs(sum(w for _, w in row[5]) - 1) < Decimal('1e-35') for row in base)


def test_invalid_curve_rejected():
    with pytest.raises(ValueError):
        calculate([(1, Decimal('0'), Decimal('1'))], BUCKETS, PARAMS, SCENARIOS)
