"""Loopback report service for the authenticated Metabase IRRBB page."""

import argparse
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from math import isclose
from pathlib import Path
from tempfile import TemporaryDirectory

from .analysis import analyze
from .data import Config, DataError, load_csv
from .explanation import explain
from .mai_provider import MAIProvider
from .portfolio_dashboard import render_portfolio
from .portfolio_data import iso, validate
from .report import save_report
from .shared_curves import BASE_QUERY, alternative_demo, with_mart_curves
from .synthetic import generate

MAX_REQUEST = 4 * 1024 * 1024
LOG = logging.getLogger(__name__)


class ServiceUnavailable(Exception):
    pass


def query_mart(dates):
    import psycopg

    dsn = os.getenv("DATABASE_DSN")
    if not dsn:
        raise ServiceUnavailable
    try:
        with psycopg.connect(dsn, connect_timeout=5,
                             options="-c default_transaction_read_only=on -c statement_timeout=15000") as conn:
            return conn.execute(BASE_QUERY, (dates,)).fetchall()
    except psycopg.Error as error:
        LOG.warning("Curves query failed (%s)", type(error).__name__)
        raise ServiceUnavailable from None


def check_audited_curves(raw, dataset):
    """Keep independent PV audit tied to the exact input discount factors."""
    original = validate(raw, "Контрольные кривые")
    for day, expected in original.curves.items():
        current = dataset.curves[day]
        for field in ("tenors", "discount_factors"):
            left, right = expected.get(field, []), current[field]
            if len(left) != len(right) or not all(
                isclose(a, b, rel_tol=1e-6, abs_tol=1e-9) for a, b in zip(left, right)
            ):
                raise DataError(f"{day}: кривая в витрине расходится с кривой контрольного прогона.")


def metric_report(request):
    with TemporaryDirectory(prefix="metric-report-") as temp:
        directory = Path(temp)
        if request["mode"] == "metric-demo":
            data_path, config_path = generate(directory, entities=80)
            config = Config.load(config_path)
        else:
            data_path = directory / "snapshots.csv"
            data_path.write_text(request["dataset"]["csv"], encoding="utf-8")
            settings = request["dataset"]["config"]
            config = Config(**settings)

        # Bound work on the synchronous UI path. The CLI has its own configurable limits.
        config.trees = 24
        config.stability_runs = 3
        config.permutations = 32
        config.max_evaluation_cells = 2_000_000
        frame, provenance = load_csv(data_path, config)
        provenance["path"] = data_path.name
        if len(frame) > 2500 or len(frame.columns) > 24 or (config.period in frame and frame[config.period].nunique() > 8):
            raise DataError("Для веб-отчёта поддерживается до 2500 строк, 24 колонок и 8 периодов.")
        analysis = analyze(frame, config, provenance)
        provider = None
        if request["mode"] == "metric-demo" and os.getenv("MAI_API_KEY"):
            provider = MAIProvider(os.environ["MAI_API_KEY"],
                                   model=os.getenv("MAI_ANALYSIS_MODEL") or "qwen3.8-flash-next",
                                   ca_file=os.getenv("MAI_CA_FILE") or None, timeout=8)
        explanation = explain(analysis, provider=provider)
        page = save_report(analysis, explanation, directory)
        return {"html": page.read_text(encoding="utf-8"), "metric": config.target,
                "units": config.units, "difference": analysis["comparison"],
                "factors": analysis["factors"], "reliability": analysis["reliability"]["status"],
                "explanation": explanation["text"], "provider": explanation["provider"],
                "validation": explanation["validation"]}


def report(request):
    mode = request["mode"]
    if mode in ("metric-demo", "metric-csv"):
        return metric_report(request)
    if mode == "demo":
        dataset = validate(alternative_demo(2412), "Синтетическое демо")
    elif mode == "postgres":
        raw = request["dataset"]
        snapshots = raw["manifest"]["valuation_dates"]
        if len(snapshots) != 2:
            raise ValueError("Exactly two valuation dates are required")
        dates = [iso(row["as_of"], "valuation_dates") for row in snapshots]
        if len(set(dates)) != 2:
            raise ValueError("Valuation dates must be distinct")
        rows = query_mart(dates)
        dataset = with_mart_curves(raw, rows)
        if dataset.manifest.get("team_import"):
            check_audited_curves(raw, dataset)
    else:
        raise ValueError("Unsupported report mode")
    with TemporaryDirectory(prefix="portfolio-report-") as temp:
        directory = Path(temp)
        page = render_portfolio(directory, dataset)
        comparison = json.loads((directory / "comparison.json").read_text(encoding="utf-8"))["comparison"]
        history = json.loads((directory / "history.json").read_text(encoding="utf-8"))["analysis"]
        scenarios = json.loads((directory / "scenarios.json").read_text(encoding="utf-8"))["dates"]
        shifts = [{"date": day, "complete": scenario["coverage_complete"] and bool(scenario["portfolio"]),
                   "values": [{"bps": int(bps), "pv": values["0"]}
                              for bps, values in (scenario["portfolio"] or {}).get("values", {}).items() if "0" in values]}
                  for day, scenario in scenarios.items()]
        return {"html": page.read_text(encoding="utf-8"), "comparison": comparison,
                "history": history, "shifts": shifts}


class ReportHandler(BaseHTTPRequestHandler):
    def setup(self):
        self.request.settimeout(10)
        super().setup()

    def reply(self, status, result):
        payload = json.dumps(result, ensure_ascii=False, allow_nan=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"status": "ok"})
        return self.reply(404, {})

    def do_POST(self):
        if self.path != "/report":
            return self.reply(404, {})
        request = {}
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= MAX_REQUEST:
                return self.reply(413, {"message": "Недопустимый размер запроса."})
            request = json.loads(self.rfile.read(size))
            output = report(request)
        except DataError as error:
            return self.reply(400, {"message": str(error)[:350]})
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
            message = "Проверьте формат двух срезов и наличие кривых на обе даты."
            if isinstance(request, dict) and request.get("mode") in ("metric-demo", "metric-csv"):
                message = "Проверьте CSV и поля конфигурации анализа."
            return self.reply(400, {"message": message})
        except ServiceUnavailable:
            return self.reply(503, {"message": "Витрина кривых временно недоступна."})
        except Exception as error:
            LOG.error("Report generation failed (%s)", type(error).__name__)
            return self.reply(500, {"message": "Не удалось построить отчёт."})
        return self.reply(200, output)


def create_server(port=8767):
    return HTTPServer(("127.0.0.1", port), ReportHandler)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8767)
    with create_server(parser.parse_args().port) as server:
        server.serve_forever()
