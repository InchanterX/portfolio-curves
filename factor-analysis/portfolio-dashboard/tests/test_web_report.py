import json
from threading import Thread
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

from factor_analysis.web_report import create_server


@pytest.fixture
def report_url():
    with create_server(port=0) as server:
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield f"http://127.0.0.1:{server.server_port}/report"
        finally:
            server.shutdown()
            thread.join()


def post(url, payload):
    return urlopen(Request(url, json.dumps(payload).encode(), {"Content-Type": "application/json"}), timeout=55)


def test_demo_returns_existing_dashboard(report_url):
    with post(report_url, {"mode": "demo"}) as response:
        assert response.headers["Cache-Control"] == "no-store"
        report = json.load(response)
    assert all(tab in report["html"] for tab in ("Сравнение дат", "Анализ сделок", "Важность факторов"))
    assert "__PORTFOLIO_PAYLOAD__" not in report["html"]
    comparison = report["comparison"]
    assert comparison["pv_b"] - comparison["pv_a"] == pytest.approx(comparison["delta"])
    assert comparison["ranking"] and comparison["deals"]
    assert report["history"]["status"]
    assert [row["date"] for row in report["shifts"]] == [comparison["date_a"], comparison["date_b"]]
    assert all(any(value["bps"] == 0 for value in row["values"]) for row in report["shifts"])


def test_invalid_dataset_is_rejected(report_url):
    with pytest.raises(HTTPError) as err:
        post(report_url, {"mode": "postgres", "dataset": {}})
    assert err.value.code == 400


def test_database_mode_renders_data_with_mart_curves(report_url, monkeypatch):
    from factor_analysis import web_report
    from factor_analysis.shared_curves import alternative_demo

    raw = alternative_demo(2412)
    rows = [(item["as_of"], 10, 1, 1, tenor, 12.0)
            for item in raw["manifest"]["valuation_dates"] for tenor in (n / 4 for n in range(1, 20))]
    monkeypatch.setattr(web_report, "query_mart", lambda dates: rows)
    raw.pop("curves", None)
    with post(report_url, {"mode": "postgres", "dataset": raw}) as response:
        html = json.load(response)["html"]
    assert "mart.v_irrbb_curve" in html


def test_universal_csv_uses_configured_target_and_returns_grounded_report(report_url, tmp_path):
    from factor_analysis.synthetic import generate

    data, config = generate(tmp_path, entities=60)
    csv = data.read_text(encoding="utf-8").replace(",NPV", ",custom_metric", 1)
    settings = json.loads(config.read_text(encoding="utf-8"))
    settings = {key: settings[key] for key in ("target_definition", "units", "row_definition",
                                               "before", "after", "aggregation", "data_kind")}
    settings["target"] = "custom_metric"
    with post(report_url, {"mode": "metric-csv", "dataset": {"csv": csv, "config": settings}}) as response:
        result = json.load(response)
    assert result["metric"] == "custom_metric"
    assert result["difference"]["change"] == pytest.approx(
        sum(item["contribution"] for item in result["factors"]) + result["difference"]["residual"]
    )
    assert result["provider"] == "template"
    assert "/comparison/change" in result["explanation"]
    assert "Зависимости" in result["html"]
