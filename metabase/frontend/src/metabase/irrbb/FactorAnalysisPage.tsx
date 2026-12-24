import { useEffect, useRef, useState } from "react";
import { t } from "ttag";

import S from "./PortfolioPage.module.css";

type Report = {
  html: string;
  comparison: {
    date_a: string;
    date_b: string;
    pv_a: number;
    pv_b: number;
    delta: number;
    complete: boolean;
    explanation: string;
    ranking: { factor: string; amount: number }[];
    deals: { deal_id: string; status: string; contribution: number | null }[];
    warnings: string[];
  };
  history: { status: string; reason?: string };
  shifts: {
    date: string;
    complete: boolean;
    values: { bps: number; pv: number }[];
  }[];
};

const MAX_FILE = 2 * 1024 * 1024;
const money = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
});

export function FactorAnalysisPage() {
  const [file, setFile] = useState<File>();
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  async function run(mode: "demo" | "postgres") {
    if (active.current) {
      return;
    }
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError("");
    setReport(undefined);
    try {
      let dataset: unknown;
      if (mode === "postgres") {
        if (!file || file.size > MAX_FILE) {
          throw new Error(t`Выберите JSON-файл размером до 2 МБ.`);
        }
        try {
          dataset = JSON.parse((await file.text()).replace(/^\uFEFF/, ""));
        } catch {
          throw new Error(t`Не удалось прочитать JSON.`);
        }
        if (!dataset || typeof dataset !== "object" || Array.isArray(dataset)) {
          throw new Error(t`JSON должен содержать объект с двумя срезами.`);
        }
      }
      const response = await fetch("/api/factor-analysis/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, dataset }),
        signal: request.signal,
      });
      if (response.status === 403) {
        throw new Error(t`Для запуска нужен доступ администратора Metabase.`);
      }
      const result = await response.json();
      if (!response.ok) {
        throw new Error(
          typeof result?.message === "string"
            ? result.message
            : t`Не удалось построить отчёт.`,
        );
      }
      if (
        typeof result?.html !== "string" ||
        !Number.isFinite(result.comparison?.delta) ||
        !Array.isArray(result.comparison?.ranking) ||
        !Array.isArray(result.comparison?.deals) ||
        !Array.isArray(result.comparison?.warnings) ||
        !Array.isArray(result.shifts) ||
        !result.history?.status
      ) {
        throw new Error(t`Сервис вернул неполный отчёт.`);
      }
      setReport(result);
    } catch (reason) {
      if (!request.signal.aborted) {
        setError(reason instanceof Error ? reason.message : t`Ошибка запроса.`);
      }
    } finally {
      active.current = null;
      if (!request.signal.aborted) {
        setBusy(false);
      }
    }
  }

  function download(html: string) {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "factor-analysis.html";
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const comparison = report?.comparison;
  const labels: Record<string, string> = {
    new: t`Новые сделки`,
    exited: t`Выбывшие сделки`,
    payments: t`Прошедшие платежи`,
    time: t`Ход времени по оставшимся потокам`,
    curve: t`Обновление кривой`,
    flows: t`Изменение прогнозных потоков`,
    residual: t`Остаток`,
  };

  return (
    <main className={S.page}>
      <h1>{t`Факторный анализ`}</h1>
      <p>{t`Сравнение PV будущих потоков между двумя датами. Это не расчёт Economic Capital.`}</p>
      <p>{t`Загрузите JSON с двумя срезами сделок и платежей команды №1. Кривые на эти даты будут взяты из общей витрины команды №2.`}</p>
      <button type="button" disabled={busy} onClick={() => run("demo")}>
        {t`Открыть демо`}
      </button>{" "}
      <label>
        {t`Файл двух срезов (JSON)`}{" "}
        <input
          type="file"
          accept=".json,application/json"
          disabled={busy}
          onChange={(event) => setFile(event.currentTarget.files?.[0])}
        />
      </label>{" "}
      <button
        type="button"
        disabled={busy || !file}
        onClick={() => run("postgres")}
      >
        {t`Сравнить срезы`}
      </button>
      {busy && <p role="status">{t`Выполняется расчёт…`}</p>}
      {error && <p role="alert">{error}</p>}
      {comparison && report && (
        <section>
          <h2>{t`Сравнение дат`}</h2>
          <p>
            {comparison.date_a}: {money.format(comparison.pv_a)} →{" "}
            {comparison.date_b}: {money.format(comparison.pv_b)}
          </p>
          <p>
            <strong>
              {t`Изменение PV`}: {money.format(comparison.delta)}
            </strong>
          </p>
          <p>{comparison.explanation}</p>
          {!comparison.complete && (
            <p role="status">{t`Срезы неполные: не все вклады подтверждены.`}</p>
          )}
          {!!comparison.warnings.length && (
            <ul>
              {comparison.warnings.map((warning, index) => (
                <li key={index}>{warning}</li>
              ))}
            </ul>
          )}
          <h2>{t`Вклад факторов за период`}</h2>
          <table>
            <thead>
              <tr>
                <th>{t`Фактор`}</th>
                <th>{t`Вклад в PV`}</th>
              </tr>
            </thead>
            <tbody>
              {comparison.ranking.map(({ factor, amount }) => (
                <tr key={factor}>
                  <td>{labels[factor] ?? factor}</td>
                  <td>{money.format(amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            {t`Важность по истории`}:{" "}
            {report.history.reason ?? report.history.status}
          </p>
          <h2>{t`Чувствительность к сдвигу кривой`}</h2>
          {report.shifts.map(({ date, values, complete }) => (
            <section key={date}>
              <h3>{date}</h3>
              {!complete && <p>{t`Неполное покрытие сделок.`}</p>}
              <table>
                <thead>
                  <tr>
                    <th>{t`Сдвиг, б.п.`}</th>
                    <th>{t`PV`}</th>
                  </tr>
                </thead>
                <tbody>
                  {values.map(({ bps, pv }) => (
                    <tr key={bps}>
                      <td>{bps}</td>
                      <td>{money.format(pv)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
          <h2>{t`Сделки`}</h2>
          {comparison.deals.length > 100 && (
            <p>{t`Показаны первые 100 сделок. Полный список в отчёте.`}</p>
          )}
          <table>
            <thead>
              <tr>
                <th>{t`Сделка`}</th>
                <th>{t`Статус`}</th>
                <th>{t`Вклад в PV`}</th>
              </tr>
            </thead>
            <tbody>
              {comparison.deals.slice(0, 100).map((deal) => (
                <tr key={deal.deal_id}>
                  <td>{deal.deal_id}</td>
                  <td>{deal.status}</td>
                  <td>
                    {deal.contribution == null
                      ? "—"
                      : money.format(deal.contribution)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            type="button"
            onClick={() => download(report.html)}
          >{t`Скачать полный HTML-отчёт`}</button>
        </section>
      )}
    </main>
  );
}
