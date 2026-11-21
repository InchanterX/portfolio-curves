INSERT INTO app.methodology_version
    (code, version_no, name, status, bucket_set_id, x, parallel_shift_pp,
     short_shift_pp, long_shift_pp, floor_mode, floor_params, interpolation_method,
     extrapolation_method, nearest_method, rate_convention, source_document, created_by)
SELECT 'irrbb_excel_stress', 1, 'Excel stress methodology v1', 'ready', s.id,
       4, 4, 5, 3, 'by_bucket',
       jsonb_object_agg(b.bucket_no::text, least(0, -1.5 + 0.03 * b.tenor_years)),
       'linear_yield', 'flat_last', 'flat_first', 'percent_per_annum',
       'Supplied stress.js and irrbb_curves.sql; unverified against Excel', 'migration'
FROM ref.bucket_set s JOIN ref.time_bucket b ON b.bucket_set_id = s.id
WHERE s.code = 'irrbb_excel' AND s.version_no = 1 GROUP BY s.id;

INSERT INTO app.scenario (code, version_no, name, shift_type, params, is_predefined, created_by)
SELECT 'irrbb_excel_v1_' || code, 1, name, code, params::jsonb, true, 'migration'
FROM (VALUES
    ('base', 'Base', '{}'), ('parallel_up', 'Parallel up', '{}'),
    ('parallel_down', 'Parallel down', '{}'),
    ('steepener', 'Steepener', '{"short_weight":0.65,"long_weight":0.9}'),
    ('flattener', 'Flattener', '{"short_weight":0.8,"long_weight":0.6}'),
    ('short_up', 'Short rate up', '{}'), ('short_down', 'Short rate down', '{}')
) definitions(code, name, params);

ALTER FUNCTION app.guard_run() SECURITY DEFINER;
ALTER FUNCTION app.guard_run() SET search_path = pg_catalog, pg_temp;
CREATE UNIQUE INDEX uq_collector_curve_run ON calc.curve_run (curve_id, methodology_id, engine_version)
WHERE created_by = 'collector';

CREATE VIEW mart.v_irrbb_curve AS
SELECT c.curve_date, c.source, c.curve_code, c.currency_code, c.revision,
       c.id AS curve_id, r.id AS curve_run_id, r.engine_version, r.finished_at,
       m.code AS methodology_code, m.version_no AS methodology_version,
       s.code AS scenario_code, s.name AS scenario_name, s.shift_type,
       b.bucket_no, b.label AS bucket_label, b.tenor_years,
       p.rate_pct AS base_rate_pct, p.value_source, p.floor_pct,
       v.shift_pp, v.shift_pp * 100 AS shift_bp,
       v.rate_pct - p.rate_pct AS actual_shift_pp,
       v.rate_before_floor_pct, v.rate_pct AS stressed_pct
FROM mart.v_latest_curve c
JOIN calc.curve_run r ON r.curve_id = c.id AND r.status = 'succeeded'
JOIN app.methodology_version m ON m.id = r.methodology_id
JOIN calc.stressed_curve_point v ON v.curve_run_id = r.id
JOIN app.scenario s ON s.id = v.scenario_id
JOIN ref.time_bucket b ON b.bucket_set_id = r.bucket_set_id AND b.bucket_no = v.bucket_no
JOIN calc.base_curve_point p ON p.curve_run_id = r.id AND p.bucket_no = v.bucket_no
WHERE m.code = 'irrbb_excel_stress' AND r.id = (
    SELECT rr.id FROM calc.curve_run rr WHERE rr.curve_id = c.id
      AND rr.methodology_id = m.id AND rr.status = 'succeeded'
    ORDER BY rr.finished_at DESC, rr.id DESC LIMIT 1
);

CREATE VIEW mart.v_irrbb_summary AS
SELECT curve_date, source, curve_code, currency_code, revision, curve_id, curve_run_id,
       engine_version, methodology_code, methodology_version, scenario_code, scenario_name,
       shift_type, min(stressed_pct) AS min_rate_pct, max(stressed_pct) AS max_rate_pct,
       max(stressed_pct) FILTER (WHERE bucket_no = 1) AS short_end_pct,
       max(stressed_pct) FILTER (WHERE bucket_no = 19) AS long_end_pct,
       max(stressed_pct) FILTER (WHERE bucket_no = 19) -
           max(stressed_pct) FILTER (WHERE bucket_no = 1) AS slope_pp,
       max(shift_bp) FILTER (WHERE bucket_no = 1) AS shift_short_bp,
       max(shift_bp) FILTER (WHERE bucket_no = 19) AS shift_long_bp,
       max(abs(shift_bp)) AS max_abs_shift_bp,
       max(abs(actual_shift_pp)) * 100 AS max_abs_actual_shift_bp
FROM mart.v_irrbb_curve
GROUP BY curve_date, source, curve_code, currency_code, revision, curve_id, curve_run_id,
         engine_version, methodology_code, methodology_version, scenario_code, scenario_name, shift_type;
