#!/usr/bin/env bash
set -euo pipefail

usage() {
    # Describe invocation and the synthetic data conventions.
    cat <<'HELP'
Usage: bash scripts/seed-demo-deals.sh [options]

  --rows N             Number of new deals (default: 200000, maximum: 2000000)
  --report-date DATE   YYYY-MM-DD; default: latest accepted RUB curve or today
  --seed N             Reproducible data seed (default: 42)
  --namespace NAME     Kubernetes namespace (default: curves-postgres-dev)
  --pod NAME           PostgreSQL pod (default: postgres-0)
  --user NAME          PostgreSQL user (default: curves)
  --database NAME      PostgreSQL database (default: curves_db)
  --local              Use local psql and standard PGHOST/PGPORT/PGPASSWORD/.pgpass
  -h, --help           Show this help

Appends synthetic deals to public.deals in one transaction. Does not import CSV.
Repeated invocations append new IDs. A table lock prevents concurrent ID allocation.
Uses epoch SECONDS at UTC midnight and rates as fractions (0.075 = 7.5%).
Synthetic code mappings (not a confirmed partner-team dictionary):
  discriminator: ANN=1, RGM=2, SIMPLE=3; currency_id: RUB=643, USD=840
  rate_type_cd: FIXED=1, FLOAT=2; day_convention_cd: ACT/365=1
  payment/repricing period_cd: annual=12, quarterly=3
Schedules are simplified demo cash flows, without holiday/calendar adjustment.
Subordinated-leg fields are left NULL. product is prefixed DEMO: for identification.
Requires migration 0006_deals and a database user with INSERT, SELECT and LOCK rights.
HELP
}

rows=200000
seed=42
report_date=''
namespace=curves-postgres-dev
pod=postgres-0
db_user=curves
database=curves_db
local_mode=false
while (($#)); do
    case "$1" in
        --rows|--seed|--report-date|--namespace|--pod|--user|--database)
            (($# >= 2)) || { printf 'Missing value for %s\n' "$1" >&2; exit 2; }
            case "$1" in
                --rows) rows=$2 ;;
                --seed) seed=$2 ;;
                --report-date) report_date=$2 ;;
                --namespace) namespace=$2 ;;
                --pod) pod=$2 ;;
                --user) db_user=$2 ;;
                --database) database=$2 ;;
            esac
            shift 2 ;;
        --local) local_mode=true; shift ;;
        -h|--help) usage; exit 0 ;;
        *) printf 'Unknown option: %s\n' "$1" >&2; exit 2 ;;
    esac
done
[[ "$rows" =~ ^[1-9][0-9]{0,6}$ ]] && ((10#$rows <= 2000000)) || {
    printf 'Rows must be between 1 and 2000000\n' >&2; exit 2;
}
[[ "$seed" =~ ^[0-9]{1,9}$ ]] || { printf 'Seed must contain 1-9 digits\n' >&2; exit 2; }
[[ -z "$report_date" || "$report_date" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || {
    printf 'Report date must be YYYY-MM-DD\n' >&2; exit 2;
}
if "$local_mode"; then
    command -v psql >/dev/null || { printf 'psql is required\n' >&2; exit 2; }
    runner=(psql)
else
    command -v kubectl >/dev/null || { printf 'kubectl is required\n' >&2; exit 2; }
    runner=(kubectl -n "$namespace" exec -i "$pod" -- psql)
fi
printf 'Appending %s synthetic deals to %s.public.deals\n' "$rows" "$database"
"${runner[@]}" -X -U "$db_user" -d "$database" -v ON_ERROR_STOP=1 \
    -v rows="$rows" -v seed="$seed" -v report_date="$report_date" <<'SQL'
\timing on
BEGIN;
SET LOCAL lock_timeout = '30s';
SET LOCAL statement_timeout = '30min';
SET LOCAL timezone = 'UTC';
LOCK TABLE public.deals IN SHARE ROW EXCLUSIVE MODE;
WITH settings AS MATERIALIZED (
    SELECT coalesce(nullif(:'report_date', '')::date,
               (SELECT max(curve_date) FROM market.curve
                WHERE status = 'accepted' AND currency_code = 'RUB'), current_date) AS report_date,
           (SELECT greatest(coalesce(max(deal_id), 0), 0) FROM public.deals) AS last_id
), samples AS MATERIALIZED (
    SELECT g AS n, s.*,
           ('x' || substr(md5(:'seed' || ':' || g::text), 1, 8))::bit(32)::bigint AS a,
           ('x' || substr(md5(:'seed' || ':' || g::text), 9, 8))::bit(32)::bigint AS b,
           ('x' || substr(md5(:'seed' || ':' || g::text), 17, 8))::bit(32)::bigint AS c
    FROM settings s CROSS JOIN generate_series(1, :rows::integer) g
), terms AS MATERIALIZED (
    SELECT *, (1 + a % 3)::integer AS kind,
           (1 + b % 5)::integer AS segment,
           (c % 10 < 4) AS floating,
           report_date - (30 + b % 1800)::integer AS start_date,
           report_date + (1 + a % 10957)::integer AS end_date,
           round((50000 + b % 50000000)::numeric, 2) AS original_amount,
           (0.07 + (c % 1800)::numeric / 10000) AS annual_rate
    FROM samples
), balances AS MATERIALIZED (
    SELECT *, round(original_amount * (0.2 + (a % 8000)::numeric / 10000), 2) AS balance,
           greatest(1, ceil((end_date - report_date)::numeric / 365))::integer AS periods
    FROM terms
), prepared AS MATERIALIZED (
    SELECT *, extract(epoch FROM report_date::timestamp)::bigint AS report_ts,
           extract(epoch FROM start_date::timestamp)::bigint AS start_ts,
           extract(epoch FROM end_date::timestamp)::bigint AS end_ts,
           CASE WHEN kind = 3 THEN 1 ELSE periods END AS payment_count,
           CASE WHEN floating THEN annual_rate - 0.025 ELSE NULL END AS base_rate
    FROM balances
), inserted AS (
    INSERT INTO public.deals (
        report_dttm, discriminator, deal_id, currency_id,
        start_principal_amt, current_principal_amt, deal_dttm, maturity_dttm,
        rate_type_cd, interest_rate, base_indicator_rate, base_indicator,
        interest_payment_rule_start_dttm, interest_payment_rule_period_cd,
        interest_payment_rule_day_num, day_convention_cd,
        regular_payment_rule_start_dttm, regular_payment_rule_period_cd,
        regular_payment_rule_day_num, repricing_rule_start_dttm,
        repricing_rule_period_cd, repricing_rule_day_num, accrued_interest,
        product, behavior_model_cd, interest_payment,
        principal_payment_dates, principal_payment_amounts,
        repricing_dttm_schedule, repricing_dttm_rate_schedule_dates,
        repricing_dttm_rate_schedule_rates,
        cap_limit_interest_rate, floor_limit_interest_rate, deal_report_dttm,
        indicator_lag_cd
    )
    SELECT report_ts, kind, last_id + n,
           CASE WHEN c % 20 = 0 THEN 840 ELSE 643 END,
           original_amount, balance, start_ts, end_ts,
           CASE WHEN floating THEN 2 ELSE 1 END,
           annual_rate, base_rate,
           CASE WHEN floating THEN CASE WHEN c % 20 = 0 THEN 'SOFR' ELSE 'RUONIA' END END,
           schedule.dates[1], 12,
           extract(day FROM end_date)::integer, 1,
           schedule.dates[1], 12, extract(day FROM end_date)::integer,
           CASE WHEN floating THEN report_ts END,
           CASE WHEN floating THEN 3 END,
           CASE WHEN floating THEN extract(day FROM report_date)::integer END,
           round(balance * annual_rate * (b % 30)::numeric / 365, 2),
           'DEMO:' || (ARRAY['mortgage', 'consumer_loans', 'car_loans',
                            'loans_corporate', 'deposits_individual'])[segment],
           CASE segment WHEN 1 THEN 'PREPAYMENT_MORTGAGE'
                        WHEN 2 THEN 'PREPAYMENT_CONSUMER'
                        WHEN 3 THEN 'PREPAYMENT_AUTO' END,
           schedule.dates, schedule.dates, schedule.amounts,
           CASE WHEN floating THEN repricing.dates END,
           CASE WHEN floating THEN repricing.dates END,
           CASE WHEN floating THEN array_fill(base_rate::double precision,
                                              ARRAY[cardinality(repricing.dates)]) END,
           CASE WHEN floating THEN annual_rate + 0.05 END,
           CASE WHEN floating THEN greatest(0, annual_rate - 0.05) END,
           report_ts, CASE WHEN floating THEN 0 END
    FROM prepared p
    CROSS JOIN LATERAL (
        SELECT array_agg(extract(epoch FROM
                   (report_date + ceil((end_date - report_date)::numeric * i / payment_count)::integer)::timestamp
               )::bigint ORDER BY i) AS dates,
               array_agg((CASE WHEN i = payment_count THEN balance - trunc(balance *
                       (CASE WHEN kind = 1
                             THEN (power(1 + annual_rate, payment_count - 1) - 1) /
                                  (power(1 + annual_rate, payment_count) - 1)
                             ELSE (payment_count - 1)::numeric / payment_count END), 2)
                   WHEN kind = 1 THEN
                       trunc(balance * (power(1 + annual_rate, i) - 1) /
                             (power(1 + annual_rate, payment_count) - 1), 2) -
                       trunc(balance * (power(1 + annual_rate, i - 1) - 1) /
                             (power(1 + annual_rate, payment_count) - 1), 2)
                   ELSE trunc(balance * i / payment_count, 2) -
                        trunc(balance * (i - 1) / payment_count, 2)
                   END)::double precision ORDER BY i) AS amounts
        FROM generate_series(1, payment_count) i
    ) schedule
    CROSS JOIN LATERAL (
        SELECT array_agg(extract(epoch FROM d)::bigint ORDER BY d) AS dates
        FROM generate_series(report_date::timestamp, end_date::timestamp,
                             interval '3 months') d
        WHERE floating
    ) repricing
    RETURNING deal_id, current_principal_amt
)
SELECT count(*) AS inserted_rows, min(deal_id) AS first_deal_id,
       max(deal_id) AS last_deal_id,
       round(sum(current_principal_amt)::numeric, 2) AS total_principal
FROM inserted;
COMMIT;
ANALYZE public.deals;
SQL
