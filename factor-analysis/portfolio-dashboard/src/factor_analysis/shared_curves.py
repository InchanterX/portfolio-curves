"""Build the portfolio dashboard using the common PostgreSQL curve mart."""
import argparse
import json
import math
import os
from collections import defaultdict
from pathlib import Path

from .portfolio_dashboard import render_portfolio
from .team_snapshots import load_team_archive
from .portfolio_data import TEAM_CONVENTION, check, dataset_payload, demo_raw, iso, rebuild_schedule, validate

BASE_QUERY = """
SELECT DISTINCT curve_date, curve_id, revision, curve_run_id, tenor_years, base_rate_pct
FROM mart.v_irrbb_curve
WHERE source = 'cbr' AND curve_code = 'zcyc' AND currency_code = 'RUB'
  AND curve_date = ANY(%s)
ORDER BY curve_date, tenor_years
"""


def with_mart_curves(raw, rows):
    groups = defaultdict(list)
    for row in rows:
        groups[str(row[0])].append(row)
    curves = []
    for item in raw["manifest"]["valuation_dates"]:
        day = item["as_of"]
        points = groups[day]
        versions = {(row[1], row[2], row[3]) for row in points}
        check(len(versions) == 1 and len(points) == 19, day,
              "нужна одна рассчитанная кривая ЦБ RUB с 19 узлами")
        curve_id, revision, run_id = versions.pop()
        terms = [float(row[4]) for row in points]
        rates = [float(row[5]) / 100 for row in points]
        curves.append(dict(as_of=day, currency="RUB", scenario_id="base",
                           curve_id=str(curve_id), curve_version=str(revision), curve_run_id=str(run_id),
                           tenors=terms, rates=rates,
                           discount_factors=[math.exp(-t*r) for t, r in zip(terms, rates)]))
    manifest = {**raw["manifest"], "convention": TEAM_CONVENTION,
                "curve_source": "mart.v_irrbb_curve · cbr/zcyc/RUB"}
    return validate({**raw, "manifest": manifest, "curves": curves}, "PostgreSQL")


def alternative_demo(seed):
    raw = demo_raw(seed, small=True)
    date_a, date_b = (item["as_of"] for item in raw["manifest"]["valuation_dates"])
    deal = next(item for item in raw["deals"] if item["as_of"] == date_b and item["deal_id"] == "SYN-002")
    prepayment = round(deal["outstanding"] * 0.1, 2)
    deal["outstanding"] -= prepayment
    raw["flows"] = [flow for flow in raw["flows"]
                    if (flow["as_of"], flow["deal_id"]) != (date_b, deal["deal_id"])]
    template = {"as_of": date_b, "deal_id": deal["deal_id"], "currency": "RUB"}
    raw["flows"].append({**template, "as_of": date_a, "payment_date": date_b,
                         "flow_type": "prepayment", "flow_id": f"{date_b}/prepayment",
                         "amount": prepayment})
    for payment in rebuild_schedule(deal, deal["annual_rate"]):
        day = payment["payment_date"]
        for kind in ("principal", "interest"):
            if payment[kind]:
                raw["flows"].append({**template, "payment_date": day, "flow_type": kind,
                                     "flow_id": f"{day}/{kind}", "amount": payment[kind]})
    raw["manifest"]["dataset_id"] = "t1-alternative-two-snapshots"
    return raw


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dataset", type=Path, help="Срезы и платежи в формате дашборда")
    parser.add_argument("--out", type=Path, default=Path("output/shared"))
    parser.add_argument("--seed", type=int, default=2412, help="Seed альтернативных синтетических срезов")
    parser.add_argument("--postgres", action="store_true", help="Загрузить кривые через DATABASE_DSN")
    parser.add_argument("--control-archive", type=Path, help="ZIP контрольных прогонов команды 1")
    parser.add_argument("--export-dataset", type=Path, help="Создать новый JSON для загрузки в Metabase")
    args = parser.parse_args()
    try:
        if args.control_archive:
            if args.dataset:
                parser.error("Выберите либо --dataset, либо --control-archive")
            specs = [(day, "compose_" + side, f"base_curve_RUB_{day}.csv")
                     for side, day in (("A", "2026-11-20"), ("B", "2026-12-09"))]
            raw = dataset_payload(load_team_archive(args.control_archive, specs, "synthetic-control",
                                                    "compose_two_dates.json"))
        elif args.dataset:
            raw = json.loads(args.dataset.read_text(encoding="utf-8-sig"))
        else:
            raw = alternative_demo(args.seed)
        if args.dataset and args.dataset.resolve().parent == args.out.resolve():
            parser.error("Выберите отдельную папку вывода")
        if args.postgres:
            dsn = os.getenv("DATABASE_DSN")
            if not dsn:
                parser.error("Задайте DATABASE_DSN для аналитической PostgreSQL")
            import psycopg
            dates = [iso(x["as_of"], "valuation_dates") for x in raw["manifest"]["valuation_dates"]]
            try:
                with psycopg.connect(dsn, connect_timeout=5,
                                     options="-c default_transaction_read_only=on -c statement_timeout=15000") as connection:
                    rows = connection.execute(BASE_QUERY, (dates,)).fetchall()
            except psycopg.Error as error:
                raise ValueError(f"Ошибка чтения витрины PostgreSQL ({type(error).__name__})") from None
            dataset = with_mart_curves(raw, rows)
        else:
            dataset = validate(raw, "Срезы портфеля")
        print(render_portfolio(args.out, dataset).resolve())
        if args.export_dataset:
            args.export_dataset.parent.mkdir(parents=True, exist_ok=True)
            with args.export_dataset.open("x", encoding="utf-8") as file:
                json.dump(dataset_payload(dataset), file, ensure_ascii=False, allow_nan=False)
            print(f"JSON для Metabase: {args.export_dataset.resolve()}")
    except (OSError, ValueError, ImportError, KeyError, TypeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
