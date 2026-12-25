import { useEffect, useState } from "react";
import { t } from "ttag";

import { Link, useNavigate, useSearchParams } from "metabase/router";
import { type IrrbbView, irrbbUrl } from "metabase/urls/irrbb";
import {
  type Curves,
  type Grid,
  type Info,
  errorMessage,
  isCurves,
  isGenerated,
  isGrid,
  isInfo,
} from "metabase-types/guards/irrbb";

import { CsvImport } from "./CsvImport";
import { Market } from "./Market";
import { Deal, Picker, formatReportDate, title, useCards } from "./Portfolio";
import { portfolioUrl } from "./origin";
import S from "./PortfolioPage.module.css";
import { ReportPage } from "./Report";
const gib = (bytes: number) =>
  (bytes / 2 ** 30).toLocaleString("ru", {
    maximumFractionDigits: 1,
  });

async function api<T>(
  validate: (value: unknown) => value is T,
  url: string,
  options?: RequestInit,
): Promise<T> {
  const res = await fetch(portfolioUrl("/dashboard/" + url), options);
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok || !validate(data)) {
    throw Error(errorMessage(data) || t`Сервис временно недоступен`);
  }
  return data;
}

function Chart({ date }: { date: string }) {
  const [data, set] = useState<Curves>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ date });
    fetch(`/api/market-curves?${query}`, { signal: controller.signal })
      .then(async (res) => {
        const value: unknown = await res.json();
        if (!res.ok || !isCurves(value) || value.market.report_date !== date) {
          throw new Error();
        }
        set(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          fail(true);
        }
      });
    return () => controller.abort();
  }, [date]);
  if (failed) {
    return <p role="alert">{t`Не удалось загрузить график кривых`}</p>;
  }
  if (!data) {
    return <p role="status">{t`Загружаем кривые…`}</p>;
  }
  return <Market data={data} />;
}

function Launch({ info }: { info: Info }) {
  const profiles: Record<string, string> = {
    ordinary: t`Смешанный`,
    million: "SIMPLE",
    heavy: t`Длинные графики`,
    annuity: t`Аннуитеты`,
    floating: t`Плавающие ставки`,
    prepayment: t`Досрочные погашения`,
    dense: t`Плотный график`,
  };
  const levels = [
    { name: t`Простой`, options: ["million"] },
    { name: t`Средний`, options: ["ordinary", "annuity"] },
    {
      name: t`Сложный`,
      options: ["floating", "prepayment", "heavy"],
    },
    { name: t`Максимальный`, options: ["dense"] },
  ];
  const description: Record<string, string> = {
    million: t`Короткие SIMPLE на 1–3 месяца с выплатой в конце срока.`,
    ordinary: t`Смешанные продукты со сроком до 5 лет.`,
    annuity: t`Аннуитетные графики со сроком до 5 лет.`,
    floating: t`Плавающие ставки с пересмотрами, срок до 5 лет.`,
    prepayment: t`Ипотечные аннуитеты с моделью досрочного погашения, срок до 5 лет.`,
    heavy: t`Смешанные продукты с длинными графиками до 40 лет.`,
    dense: t`Аннуитеты на 39–40 лет с ежемесячными платежами и пересмотрами ставки.`,
  };
  const [profile, choose] = useState("ordinary");
  const [count, setCount] = useState("256");
  const level = levels.find((l) => l.options.includes(profile)) ?? levels[1];
  const { storage } = info;
  const required = storage.reserve + Number(count) * storage.cost[profile];
  const insufficient = required > storage.free;
  const capacity = Math.max(
    0,
    Math.min(
      info.limits[profile],
      Math.floor((storage.free - storage.reserve) / storage.cost[profile]),
    ),
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const navigate = useNavigate();
  const [snapshot, wait] = useState("");
  useEffect(() => {
    if (!snapshot) {
      return;
    }
    let stopped = false,
      timer: number;
    const start = Date.now();
    async function poll() {
      try {
        const { runs } = await api(
          isInfo,
          "runs?snapshot=" + encodeURIComponent(snapshot),
        );
        if (stopped) {
          return;
        }
        if (runs.length) {
          navigate(irrbbUrl("report", runs[0][0]));
          return;
        }
        if (Date.now() - start > 3600000) {
          throw Error(
            t`Запуск ещё не зарегистрирован. Проверьте историю и журнал Data Prep для` +
              " " +
              snapshot,
          );
        }
        timer = window.setTimeout(
          poll,
          Date.now() - start > 30000 ? 5000 : 1200,
        );
      } catch (e) {
        if (!stopped) {
          setMessage(String(e));
          setBusy(false);
        }
      }
    }
    poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [navigate, snapshot]);
  return (
    <section className={S.generator}>
      <small>{t`ГЕНЕРАТОР СДЕЛОК`}</small>
      <h2>{t`Параметры портфеля`}</h2>
      <form
        className={S.launch}
        onSubmit={async (e) => {
          e.preventDefault();
          const deals = Number(new FormData(e.currentTarget).get("deals"));
          setBusy(true);
          setMessage(t`Генерируем портфель и загружаем в S3…`);
          try {
            const response = await api(isGenerated, "generate", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ profile, deals }),
            });
            setMessage(
              t`Data Prep проверяет портфель` + " " + response.snapshot,
            );
            wait(response.snapshot);
          } catch (error) {
            setMessage(String(error));
            setBusy(false);
          }
        }}
      >
        <label>
          {t`Сложность`}
          <select
            aria-label={t`Сложность`}
            disabled={busy}
            value={level.name}
            onChange={(e) =>
              choose(
                levels.find((l) => l.name === e.target.value)?.options[0] ??
                  profile,
              )
            }
          >
            {levels.map((l) => (
              <option key={l.name}>{l.name}</option>
            ))}
          </select>
        </label>
        <label>
          {t`Профиль портфеля`}
          <select
            disabled={busy}
            value={profile}
            onChange={(e) => choose(e.target.value)}
          >
            {level.options.map((p) => (
              <option key={p} value={p}>
                {profiles[p]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t`Сделок · до`} {info.limits[profile].toLocaleString("ru")}
          <input
            type="number"
            name="deals"
            required
            min={1}
            max={info.limits[profile]}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            disabled={busy}
          />
        </label>

        <div className={S.launchInfo}>
          <strong>{description[profile]}</strong> {t`Оценка с резервом`}{" "}
          {gib(storage.reserve)} {t`ГиБ —`} {gib(required)} {t`ГиБ из`}{" "}
          {gib(storage.free)} {t`ГиБ свободных.`}
          {insufficient && (
            <div role="alert">
              {t`Недостаточно места. Для этого профиля сейчас доступно до`}{" "}
              {capacity.toLocaleString("ru")} {t`сделок.`}
            </div>
          )}
        </div>
        <button className={S.primary} disabled={busy || insufficient}>
          {busy ? t`Идёт запуск…` : t`Запустить расчёт`}
          <span aria-hidden="true">→</span>
        </button>
      </form>
      {message && <p role="status">{message}</p>}
    </section>
  );
}

function Runs({ info, recent = false }: { info: Info; recent?: boolean }) {
  const states: Record<string, string> = {
    waiting: t`В очереди`,
    preparing: t`Подготовка`,
    running: t`Расчёт`,
    reporting: t`Сборка отчёта`,
    succeeded: t`Готово`,
    failed: t`Ошибка`,
    canceled: t`Отменён`,
  };
  return (
    <div className={S.work}>
      {recent ? (
        <div className={S.heading}>
          <h2>{t`Последние запуски`}</h2>
          <Link to={irrbbUrl("history")}>{t`Вся история →`}</Link>
        </div>
      ) : (
        <h1>{t`История расчётов`}</h1>
      )}
      <div className={S.scroll}>
        <table>
          <thead>
            <tr>
              {[
                t`Портфель`,
                t`Дата отчёта`,
                t`Сделок`,
                t`Статус`,
                t`Обновлено`,
                t`Данные`,
              ].map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(recent ? info.runs.slice(0, 4) : info.runs).map(
              ([id, name, state, count, day, updated]) => (
                <tr key={id}>
                  <td>
                    <Link to={irrbbUrl("report", id)} title={name}>
                      {
                        title([id, name, state, count, day, updated]).split(
                          " · ",
                        )[0]
                      }
                    </Link>
                  </td>
                  <td>{formatReportDate(day)}</td>
                  <td>{count}</td>
                  <td>
                    <span className={S.state} data-state={state}>
                      {states[state] || state}
                    </span>
                  </td>
                  <td>{new Date(updated).toLocaleString("ru")}</td>
                  <td>
                    <Link to={irrbbUrl("tables", id)}>{t`Таблицы`}</Link>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
      {!info.runs.length && <p>{t`Запусков пока нет`}</p>}
    </div>
  );
}

function Tables({
  info,
  id,
  select,
}: {
  info: Info;
  id: string;
  select: (v: string) => void;
}) {
  const files: Record<string, string> = {
    raw: t`Входной CSV`,
    curated: t`Принятые сделки`,
    quarantine: t`Отклонённые сделки`,
    curves: t`Кривые расчёта`,
  };
  const [name, choose] = useState(id ? "curated" : "public.cp_runs");
  const run = id;
  const [offset, move] = useState(0);
  const [grid, show] = useState<Grid>();
  const [error, fail] = useState("");
  const [retry, refresh] = useState(0);
  const scoped = !!files[name];
  const current = name === "public.zimmes_schema_migrations" ? "" : run;
  const col = (key: string) => grid?.columns.indexOf(key) ?? -1;
  const dealIndex = Math.max(col("deal"), col("deal_id"));
  const rowRun = (row: unknown[]) =>
    current || String(row[col("run_id")] ?? "");
  const direct = name === "raw" || name === "curated";
  const describe = dealIndex >= 0 && name !== "quarantine";
  const cards = useCards(
    !direct && describe && grid
      ? grid.rows.map((row) => [rowRun(row), String(row[dealIndex])])
      : [],
  );
  const selected = info.runs.find((r) => r[0] === current);
  useEffect(() => {
    const controller = new AbortController();
    show(undefined);
    fail("");
    if (scoped && !current) {
      fail(t`Выберите запуск для просмотра файла`);
      return;
    }
    api(
      isGrid,
      "table?" +
        new URLSearchParams({ name, run: current, offset: String(offset) }),
      {
        signal: controller.signal,
      },
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          show(data);
        }
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          fail(String(e));
        }
      });
    return () => controller.abort();
  }, [name, current, offset, retry, scoped]);
  return (
    <div className={S.work}>
      <h1>{t`Таблицы`}</h1>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          refresh(retry + 1);
        }}
      >
        <label>
          {t`Таблица`}
          <select
            aria-label={t`Таблица`}
            value={name}
            onChange={(e) => {
              choose(e.target.value);
              move(0);
              if (files[e.target.value] && !run) {
                select(info.runs[0]?.[0] || "");
              }
            }}
          >
            {["S3", "ClickHouse", "PostgreSQL"].map((group) => (
              <optgroup key={group} label={group}>
                {info.tables
                  .filter(
                    (t) =>
                      (files[t]
                        ? "S3"
                        : t.startsWith("default.")
                          ? "ClickHouse"
                          : "PostgreSQL") === group,
                  )
                  .map((t) => (
                    <option key={t} value={t}>
                      {files[t] || t}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <Picker
          runs={info.runs}
          id={current}
          disabled={name === "public.zimmes_schema_migrations"}
          all={!scoped}
          change={(v) => {
            select(v);
            move(0);
          }}
        />
        <button>{t`Обновить`}</button>
        {current && <Link to={irrbbUrl("report", current)}>{t`К отчёту`}</Link>}
      </form>
      {selected && (
        <p className={S.snapshot}>
          {selected[1]} {t`· Отчётная дата`} {formatReportDate(selected[4])}
        </p>
      )}
      {name.startsWith("worker_results.") && (
        <p>
          {t`В режиме Native S3 потоки и PV доступны в отчёте и в default.report_payments. Таблицы воркера могут быть пустыми.`}
        </p>
      )}
      {grid ? (
        <>
          <div className={S.scroll}>
            <table>
              <thead>
                <tr>
                  {describe && <th>{t`Сделка и условия`}</th>}
                  {!current && col("run_id") >= 0 && <th>{t`Портфель`}</th>}
                  {grid.columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {grid.rows.map((row, i) => (
                  <tr key={i}>
                    {describe && (
                      <td>
                        {rowRun(row) && /^\d+$/.test(String(row[dealIndex])) ? (
                          <Link
                            className={S.dealLink}
                            to={irrbbUrl(
                              "report",
                              rowRun(row),
                              String(row[dealIndex]),
                            )}
                          >
                            {t`№ ${String(row[dealIndex])} · В отчёт`}
                          </Link>
                        ) : null}
                        {direct ? (
                          <Deal
                            card={Object.fromEntries(
                              grid.columns.map((k, j) => [k, row[j]]),
                            )}
                          />
                        ) : cards ? (
                          <Deal
                            card={cards[rowRun(row) + "/" + row[dealIndex]]}
                          />
                        ) : (
                          "…"
                        )}
                      </td>
                    )}
                    {!current && col("run_id") >= 0 && (
                      <td>
                        {info.runs
                          .filter((r) => r[0] === rowRun(row))
                          .map((r) => (
                            <Link key={r[0]} to={irrbbUrl("report", r[0])}>
                              {title(r)}
                            </Link>
                          ))}
                      </td>
                    )}
                    {row.map((v, j) => {
                      const text =
                        typeof v === "object" && v !== null
                          ? JSON.stringify(v, null, 2)
                          : String(v ?? "—");
                      return (
                        <td key={j}>
                          {text.length > 90 ? (
                            <details>
                              <summary>{text.slice(0, 55)}…</summary>
                              <pre>{text}</pre>
                            </details>
                          ) : (
                            text
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!grid.rows.length && <p>{t`Нет строк для выбранных условий`}</p>}
          <footer>
            <button disabled={!offset} onClick={() => move(offset - 50)}>
              {t`Назад`}
            </button>
            {grid.rows.length > 0 && (
              <span>
                {offset + 1}–{offset + grid.rows.length}
              </span>
            )}
            <button disabled={!grid.more} onClick={() => move(offset + 50)}>
              {t`Далее`}
            </button>
          </footer>
        </>
      ) : (
        <p role="status">{error || t`Загрузка…`}</p>
      )}
    </div>
  );
}

export function PortfolioPage({ view }: { view: IrrbbView }) {
  const [params, setParams] = useSearchParams();
  const id = params.get("run") ?? "";
  function change(value: string) {
    setParams(value ? { run: value } : {});
  }
  const [info, set] = useState<Info>();
  const [error, fail] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    api(isInfo, "runs", { signal: controller.signal })
      .then(set)
      .catch((e: unknown) => {
        if (!controller.signal.aborted) {
          fail(String(e));
        }
      });
    return () => controller.abort();
  }, []);
  return (
    <div className={S.page}>
      <header>
        <span>
          {t`Аналитика`} <i>/</i> {t`Банковский портфель`}
        </span>
        {info && (
          <span>
            {t`Дата оценки`} <b>{formatReportDate(info.date)}</b>
          </span>
        )}
      </header>
      {view === "calculate" && (
        <>
          <div className={S.pageTitle}>
            <h1>{t`Расчёт портфеля`}</h1>
            <span>{t`7 сценариев · CF и PV`}</span>
          </div>
          <CsvImport />
        </>
      )}
      {view === "report" ? (
        <ReportPage
          run={id}
          change={change}
          runs={info?.runs || []}
          problem={error}
        />
      ) : !info ? (
        <div>
          {view !== "calculate" && (
            <h1>{view === "history" ? t`История расчётов` : t`Таблицы`}</h1>
          )}
          <p role={error ? "alert" : "status"}>{error || t`Загрузка…`}</p>
        </div>
      ) : view === "tables" ? (
        <Tables info={info} id={id} select={change} />
      ) : view === "history" ? (
        <Runs info={info} />
      ) : (
        <>
          <div className={S.desk}>
            <Launch info={info} />
            <Chart key={info.date} date={info.date} />
          </div>
          <section className={S.recent}>
            <Runs info={info} recent />
          </section>
        </>
      )}
    </div>
  );
}
