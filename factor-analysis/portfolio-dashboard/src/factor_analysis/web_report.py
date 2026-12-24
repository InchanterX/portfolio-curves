"""Loopback report service for the authenticated Metabase IRRBB page."""

import argparse
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory

from .portfolio_dashboard import render_portfolio
from .portfolio_data import iso, validate
from .shared_curves import BASE_QUERY, alternative_demo, with_mart_curves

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


def report(request):
    mode = request["mode"]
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
        dataset = with_mart_curves(raw, query_mart(dates))
    else:
        raise ValueError("Unsupported report mode")
    with TemporaryDirectory(prefix="portfolio-report-") as temp:
        directory = Path(temp)
        page = render_portfolio(directory, dataset)
        comparison = json.loads((directory / "comparison.json").read_text(encoding="utf-8"))["comparison"]
        history = json.loads((directory / "history.json").read_text(encoding="utf-8"))["analysis"]
        scenarios = json.loads((directory / "scenarios.json").read_text(encoding="utf-8"))["dates"]
        shifts = [{"date": day, "complete": scenario["coverage_complete"],
                   "values": [{"bps": int(bps), "pv": values["0"]}
                              for bps, values in scenario["portfolio"]["values"].items() if "0" in values]}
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
        try:
            size = int(self.headers.get("Content-Length", 0))
            if not 0 < size <= MAX_REQUEST:
                return self.reply(413, {"message": "Недопустимый размер запроса."})
            output = report(json.loads(self.rfile.read(size)))
        except (ValueError, KeyError, TypeError, AttributeError, RecursionError):
            return self.reply(400, {"message": "Проверьте формат двух срезов и наличие кривых на обе даты."})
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
