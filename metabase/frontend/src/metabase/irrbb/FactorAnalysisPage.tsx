import { t } from "ttag";

import S from "./PortfolioPage.module.css";

export function FactorAnalysisPage() {
  return (
    <iframe
      className={S.factorAnalysis}
      title={t`Факторный анализ`}
      src="/app/assets/factor-analysis/index.html"
      sandbox="allow-scripts allow-downloads"
    />
  );
}
