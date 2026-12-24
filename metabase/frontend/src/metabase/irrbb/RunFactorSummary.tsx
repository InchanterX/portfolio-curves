import { t } from "ttag";

import type { Report } from "metabase-types/guards/irrbb";

import S from "./PortfolioPage.module.css";

const format = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

export function RunFactorSummary({ report }: { report: Report }) {
  const totals = report.summary.totals.filter((row) => row.bucket === "all");
  const effects = totals.flatMap((row) => {
    const base = totals.find(
      (candidate) =>
        candidate.currency === row.currency && candidate.scenario === "base",
    );
    if (!base || row.scenario === "base" || !row.npv || !base.npv) {
      return [];
    }
    const basePV = Number(base.npv);
    const stressedPV = Number(row.npv);
    if (!Number.isFinite(basePV) || !Number.isFinite(stressedPV)) {
      return [];
    }
    return [{ ...row, basePV, stressedPV, effect: stressedPV - basePV }];
  });
  effects.sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
  return (
    <details className={S.lookup} open>
      <summary>{t`Факторный разбор расчёта`}</summary>
      <p>{t`Вклад сценария — разность между стрессовым и базовым NPV на одну дату. Сценарии сравниваются отдельно.`}</p>
      {effects.length ? (
        <div className={S.scroll}>
          <table>
            <thead>
              <tr>
                <th>{t`Валюта`}</th>
                <th>{t`Сценарий`}</th>
                <th>{t`Базовый NPV`}</th>
                <th>{t`Стрессовый NPV`}</th>
                <th>ΔNPV</th>
              </tr>
            </thead>
            <tbody>
              {effects.map((row) => (
                <tr key={row.currency + "/" + row.scenario}>
                  <td>{row.currency === "643" ? "RUB" : row.currency}</td>
                  <td>{row.scenario}</td>
                  <td>{format.format(row.basePV)}</td>
                  <td>{format.format(row.stressedPV)}</td>
                  <td>{format.format(row.effect)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>{t`Нет пар базового и стрессового NPV по одной валюте.`}</p>
      )}
    </details>
  );
}
