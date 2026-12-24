"""Generate the public synthetic example only, without database access."""
from pathlib import Path
from tempfile import TemporaryDirectory

from factor_analysis.portfolio_dashboard import render_portfolio
from factor_analysis.portfolio_data import validate
from factor_analysis.shared_curves import alternative_demo

target = Path("metabase/resources/frontend_client/app/assets/factor-analysis")
with TemporaryDirectory() as tmp:
    portfolio = validate(alternative_demo(2412), "Срезы портфеля")
    report = render_portfolio(Path(tmp), portfolio).read_text(encoding="utf-8")
    before, script = report.split("<script>\n", 1)
    javascript, after = script.split("</script>", 1)
    target.mkdir(parents=True, exist_ok=True)
    (target / "dashboard.js").write_text(javascript, encoding="utf-8")
    (target / "index.html").write_text(
        before + '<script src="./dashboard.js"></script>' + after, encoding="utf-8"
    )
