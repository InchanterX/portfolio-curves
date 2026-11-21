import logging

from curves_collector.calculation import calculate

LOGGER = logging.getLogger(__name__)
ENGINE = 'irrbb-stress-v1'


class StressRepository:
    def __init__(self, connection):
        """Use the collector session and its advisory lock."""
        self.connection = connection

    def process(self, start=None, end=None):
        """Calculate all missing latest curves and retry failed runs."""
        with self.connection.transaction():
            m = self.connection.execute(
                "SELECT id,bucket_set_id,x,parallel_shift_pp,short_shift_pp,long_shift_pp,floor_params "
                "FROM app.methodology_version WHERE code='irrbb_excel_stress' AND version_no=1 "
                "AND status='ready'"
            ).fetchone()
            if not m:
                raise ValueError('Stress methodology is unavailable')
            scenarios = self.connection.execute(
                "SELECT id,shift_type,params FROM app.scenario "
                "WHERE code LIKE 'irrbb_excel_v1_%%' AND version_no=1 ORDER BY id"
            ).fetchall()
            buckets = self.connection.execute(
                'SELECT bucket_no,tenor_years FROM ref.time_bucket WHERE bucket_set_id=%s ORDER BY bucket_no',
                (m[1],),
            ).fetchall()
            curves = self.connection.execute(
                "SELECT c.id,c.curve_date FROM mart.v_latest_curve c "
                "WHERE c.source='cbr' AND c.curve_code='zcyc' AND c.currency_code='RUB' "
                "AND (%s::date IS NULL OR c.curve_date >= %s::date) "
                "AND (%s::date IS NULL OR c.curve_date <= %s::date) "
                "AND NOT EXISTS (SELECT 1 FROM calc.curve_run r WHERE r.curve_id=c.id "
                "AND r.methodology_id=%s AND r.engine_version=%s AND r.created_by='collector' "
                "AND r.status='succeeded') ORDER BY c.curve_date",
                (start, start, end, end, m[0], ENGINE),
            ).fetchall()
        failed = 0
        for curve_id, day in curves:
            run_id = None
            try:
                with self.connection.transaction():
                    row = self.connection.execute(
                        "SELECT id FROM calc.curve_run WHERE curve_id=%s AND methodology_id=%s "
                        "AND engine_version=%s AND created_by='collector'", (curve_id, m[0], ENGINE),
                    ).fetchone()
                    if row:
                        run_id = row[0]
                    else:
                        run_id = self.connection.execute(
                            "INSERT INTO calc.curve_run(curve_id,methodology_id,bucket_set_id,"
                            "reporting_date,created_by,engine_version) VALUES (%s,%s,%s,%s,'collector',%s) "
                            "RETURNING id", (curve_id, m[0], m[1], day, ENGINE),
                        ).fetchone()[0]
                        with self.connection.cursor() as cursor:
                            cursor.executemany('INSERT INTO calc.run_scenario VALUES (%s,%s)',
                                               [(run_id, s[0]) for s in scenarios])
                with self.connection.transaction():
                    self.connection.execute(
                        "UPDATE calc.curve_run SET status='running',attempt=attempt+1,"
                        "started_at=now(),finished_at=NULL,error_message=NULL WHERE id=%s", (run_id,),
                    )
                    points = self.connection.execute(
                        'SELECT point_no,tenor_years,rate_pct FROM market.curve_point '
                        'WHERE curve_id=%s ORDER BY point_no', (curve_id,),
                    ).fetchall()
                    base, stress = calculate(points, buckets, m[2:], scenarios)
                    with self.connection.cursor() as cursor:
                        cursor.executemany(
                            'INSERT INTO calc.base_curve_point '
                            '(curve_run_id,curve_id,bucket_set_id,bucket_no,rate_pct,value_source,'
                            'exp_factor,one_minus_exp_factor,floor_pct) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s)',
                            [(run_id, curve_id, m[1], n, rate, kind, decay, 1-decay, floor)
                             for n, rate, kind, decay, floor, _ in base],
                        )
                        cursor.executemany(
                            'INSERT INTO calc.base_point_source '
                            '(curve_run_id,bucket_no,curve_id,point_no,weight) VALUES (%s,%s,%s,%s,%s)',
                            [(run_id, n, curve_id, point, weight)
                             for n, _, _, _, _, sources in base for point, weight in sources],
                        )
                        cursor.executemany(
                            'INSERT INTO calc.stressed_curve_point '
                            '(curve_run_id,scenario_id,bucket_no,shift_pp,rate_before_floor_pct,rate_pct) '
                            'VALUES (%s,%s,%s,%s,%s,%s)',
                            [(run_id, *item) for item in stress],
                        )
                    self.connection.execute(
                        "UPDATE calc.curve_run SET status='succeeded',finished_at=now() WHERE id=%s", (run_id,),
                    )
            except Exception as exc:
                failed += 1
                LOGGER.exception('Calculation failed for curve %s, run %s', curve_id, run_id)
                if run_id is not None:
                    with self.connection.transaction():
                        self.connection.execute(
                            "UPDATE calc.curve_run SET status='failed',attempt=attempt+1,"
                            "started_at=now(),finished_at=now(),error_message=%s WHERE id=%s",
                            (type(exc).__name__, run_id),
                        )
        LOGGER.info('Stress calculations: %s attempted, %s failed', len(curves), failed)
        if failed:
            raise RuntimeError('Some stress calculations failed')
        return len(curves)
