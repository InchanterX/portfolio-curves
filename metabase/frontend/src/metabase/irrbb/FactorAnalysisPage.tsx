import { useEffect, useRef, useState } from "react";
import { t } from "ttag";

import { useSearchParams } from "metabase/router";
import {
  type Report as CalculatorReport,
  isReport,
} from "metabase-types/guards/irrbb";

import S from "./PortfolioPage.module.css";
import { RunFactorSummary } from "./RunFactorSummary";

type Report = {
  html: string;
  comparison: {
    date_a: string;
    date_b: string;
    pv_a: number | null;
    pv_b: number | null;
    delta: number | null;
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

type Mode = "demo" | "postgres" | "metric-demo" | "metric-csv";

type MetricReport = {
  html: string;
  metric: string;
  units: string;
  difference: { change: number; residual: number };
  reliability: string;
  explanation: string;
  provider: string;
  validation: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isMetricReport(value: unknown): value is MetricReport {
  return (
    isRecord(value) &&
    typeof value.html === "string" &&
    typeof value.metric === "string" &&
    typeof value.units === "string" &&
    typeof value.reliability === "string" &&
    typeof value.explanation === "string" &&
    typeof value.provider === "string" &&
    typeof value.validation === "string" &&
    isRecord(value.difference) &&
    typeof value.difference.change === "number" &&
    typeof value.difference.residual === "number"
  );
}

function isPortfolioReport(value: unknown): value is Report {
  return (
    isRecord(value) &&
    typeof value.html === "string" &&
    isRecord(value.comparison) &&
    typeof value.comparison.date_a === "string" &&
    typeof value.comparison.date_b === "string" &&
    (typeof value.comparison.pv_a === "number" ||
      value.comparison.pv_a === null) &&
    (typeof value.comparison.pv_b === "number" ||
      value.comparison.pv_b === null) &&
    (typeof value.comparison.delta === "number" ||
      value.comparison.delta === null) &&
    Array.isArray(value.comparison.ranking) &&
    Array.isArray(value.comparison.deals) &&
    Array.isArray(value.comparison.warnings) &&
    Array.isArray(value.shifts) &&
    isRecord(value.history) &&
    typeof value.history.status === "string"
  );
}

const MAX_FILE = 2 * 1024 * 1024;
const money = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "RUB",
});

function displayMoney(value: number | null) {
  return value === null ? "—" : money.format(value);
}

function CalculatorResult({ runId }: { runId: string }) {
  const [result, setResult] = useState<CalculatorReport>();
  const [message, setMessage] = useState(t`Загружаем результат команды 1…`);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    async function load() {
      try {
        const response = await fetch(
          "/v1/runs/" + encodeURIComponent(runId) + "/summary",
          { signal: controller.signal },
        );
        if (controller.signal.aborted) {
          return;
        }
        if (response.status === 202 && ++attempts < 120) {
          setMessage(t`Расчёт ещё выполняется. Данные появятся автоматически.`);
          timer = setTimeout(load, 2000);
          return;
        }
        const data: unknown = await response.json();
        if (!response.ok || response.status === 202 || !isReport(data)) {
          throw new Error();
        }
        if (!controller.signal.aborted) {
          setResult(data);
        }
      } catch {
        if (!controller.signal.aborted) {
          setMessage(
            t`Результат недоступен. Проверьте статус запуска в истории расчётов.`,
          );
        }
      }
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [runId]);

  return result ? (
    <RunFactorSummary report={result} />
  ) : (
    <p role="status">{message}</p>
  );
}

export function FactorAnalysisPage() {
  const [params] = useSearchParams();
  const runId = params.get("run");
  const [file, setFile] = useState<File>();
  const [csv, setCsv] = useState<File>();
  const [config, setConfig] = useState<File>();
  const [metric, setMetric] = useState<MetricReport>();
  const [report, setReport] = useState<Report>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  async function run(mode: Mode) {
    if (active.current) {
      return;
    }
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    setError("");
    setReport(undefined);
    setMetric(undefined);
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
      if (mode === "metric-csv") {
        if (!csv || !config || csv.size + config.size > MAX_FILE) {
          throw new Error(
            t`Выберите CSV и настройки JSON общим размером до 2 МБ.`,
          );
        }
        let settings: unknown;
        try {
          settings = JSON.parse((await config.text()).replace(/^\uFEFF/, ""));
        } catch {
          throw new Error(t`Не удалось прочитать настройки JSON.`);
        }
        if (!isRecord(settings)) {
          throw new Error(t`Настройки должны быть объектом JSON.`);
        }
        dataset = { csv: await csv.text(), config: settings };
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
      const result: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          isRecord(result) && typeof result.message === "string"
            ? result.message
            : t`Не удалось построить отчёт.`,
        );
      }
      if (isMetricReport(result)) {
        setMetric(result);
      } else if (isPortfolioReport(result)) {
        setReport(result);
      } else {
        throw new Error(t`Сервис вернул неполный отчёт.`);
      }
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
      {runId && <CalculatorResult key={runId} runId={runId} />}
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
      <section>
        <h2>{t`Универсальный анализ метрики`}</h2>
        <p>{t`Загрузите историю метрики по объектам и настройте две даты сравнения в JSON. Для обучения нужны более ранние периоды. В полном отчёте доступны вклады, нелинейности и взаимодействия.`}</p>
        <button
          type="button"
          disabled={busy}
          onClick={() => run("metric-demo")}
        >
          {t`Открыть демо NPV`}
        </button>{" "}
        <label>
          {t`История (CSV)`}{" "}
          <input
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(event) => setCsv(event.currentTarget.files?.[0])}
          />
        </label>{" "}
        <label>
          {t`Настройки (JSON)`}{" "}
          <input
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(event) => setConfig(event.currentTarget.files?.[0])}
          />
        </label>{" "}
        <button
          type="button"
          disabled={busy || !csv || !config}
          onClick={() => run("metric-csv")}
        >
          {t`Проанализировать CSV`}
        </button>
      </section>
      {metric && (
        <section>
          <h2>{metric.metric}</h2>
          <p>
            {t`Изменение`} {metric.difference.change.toFixed(2)} {metric.units}
          </p>
          <p>
            {t`Необъяснённый остаток`} {metric.difference.residual.toFixed(2)}{" "}
            {metric.units}
          </p>
          <p>
            {metric.reliability === "limited"
              ? t`Ограниченная надёжность. Подробности в отчёте.`
              : t`Диагностические проверки пройдены.`}
          </p>
          <details open>
            <summary>
              {metric.provider === "mai" && metric.validation === "accepted"
                ? t`Объяснение с LLM МАИ`
                : t`Объяснение по расчётным фактам`}
            </summary>
            {metric.explanation.split("\n\n").map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </details>
          <button type="button" onClick={() => download(metric.html)}>
            {t`Скачать отчёт по метрике`}
          </button>
        </section>
      )}
      {comparison && report && (
        <section>
          <h2>{t`Сравнение дат`}</h2>
          <p>
            {comparison.date_a}: {displayMoney(comparison.pv_a)} →{" "}
            {comparison.date_b}: {displayMoney(comparison.pv_b)}
          </p>
          <p>
            <strong>
              {t`Изменение PV`}: {displayMoney(comparison.delta)}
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
              {!values.length && <p>{t`Нет доступных сценариев.`}</p>}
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
