import { useEffect, useState } from "react";
import { t } from "ttag";

import { type Card, type Run, isRecord } from "metabase-types/guards/irrbb";

import { portfolioUrl } from "./origin";
import S from "./PortfolioPage.module.css";

export function formatReportDate(value: string) {
  return value?.split("-").reverse().join(".") ?? "";
}

export function title([, snapshot, state, count, , updated]: Run) {
  const names: Record<string, string> = {
    million: "SIMPLE",
    ordinary: t`Смешанный`,
    heavy: t`Длинные графики`,
    annuity: t`Аннуитеты`,
    floating: t`Плавающие ставки`,
    prepayment: t`Досрочные погашения`,
    dense: t`Плотный график`,
  };
  const status: Record<string, string> = {
    waiting: t`В очереди`,
    preparing: t`Подготовка`,
    running: t`Расчёт`,
    reporting: t`Сборка отчёта`,
    succeeded: t`Готово`,
    failed: t`Ошибка`,
    canceled: t`Отменён`,
  };
  const profile = snapshot.match(/^(?:ui|happy)-([a-z]+)-/i)?.[1];
  const label =
    (profile && names[profile]) ||
    (/^mai\d+-constraints-/.test(snapshot)
      ? t`МАИ с проверкой ограничений`
      : /^mai\d+-main-/.test(snapshot)
        ? t`МАИ исходный`
        : snapshot.replace(/^mai/i, t`МАИ` + " "));
  const time = new Date(updated).toLocaleString("ru", {
    dateStyle: "short",
    timeStyle: "medium",
  });
  return [
    label,
    Number(count || 0).toLocaleString("ru") + " " + t`сделок`,
    time,
    status[state] || state,
  ].join(" · ");
}
export function Picker({
  runs,
  id,
  change,
  all = false,
  disabled = false,
}: {
  runs: Run[];
  id: string;
  change: (v: string) => void;
  all?: boolean;
  disabled?: boolean;
}) {
  const [search, set] = useState("");
  const active = runs.find((r) => r[0] === id);
  const matches = runs.filter((r) =>
    [title(r), r[1], r[0], r[3], r[4], formatReportDate(r[4])]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <label>
        {t`Поиск портфеля`}
        <input
          type="search"
          placeholder={t`МАИ, SIMPLE, дата или имя`}
          disabled={disabled}
          value={search}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <label className={S.runPicker}>
        {t`Запуск / портфель`}
        <select
          aria-label={t`Запуск / портфель`}
          disabled={disabled}
          value={id}
          onChange={(e) => {
            change(e.target.value);
            set("");
          }}
        >
          <option value="" disabled={!all}>
            {all ? t`Все запуски` : t`Выберите запуск`}
          </option>
          {id && (!active || !matches.includes(active)) && (
            <option value={id} disabled>
              {active ? title(active) : t`Текущий запуск`}
            </option>
          )}
          {matches.map((r) => (
            <option key={r[0]} value={r[0]}>
              {title(r)}
            </option>
          ))}
          {!matches.length && <option disabled>{t`Нет совпадений`}</option>}
        </select>
      </label>
    </>
  );
}

export function useCards(pairs: string[][]) {
  const [result, set] = useState<{
    key: string;
    cards: Record<string, Card>;
  }>();
  const key = JSON.stringify(pairs);
  useEffect(() => {
    const controller = new AbortController();
    const groups = new Map<string, Set<string>>();
    const entries: unknown = JSON.parse(key);
    if (!Array.isArray(entries)) {
      return;
    }
    for (const pair of entries) {
      if (!Array.isArray(pair)) {
        continue;
      }
      const run: unknown = pair[0],
        id: unknown = pair[1];
      if (typeof run !== "string" || typeof id !== "string") {
        continue;
      }
      if (!run || !/^\d+$/.test(id)) {
        continue;
      }
      if (!groups.has(run)) {
        groups.set(run, new Set());
      }
      groups.get(run)?.add(id);
    }
    async function load() {
      const cards: Record<string, Card> = {};
      for (const [run, ids] of groups) {
        try {
          const res = await fetch(
            portfolioUrl("/dashboard/deals?") +
              new URLSearchParams({ run, ids: [...ids].join(",") }),
            { signal: controller.signal },
          );
          if (res.ok) {
            const data: unknown = await res.json();
            if (isRecord(data)) {
              for (const [id, card] of Object.entries(data)) {
                if (isRecord(card)) {
                  cards[run + "/" + id] = card;
                }
              }
            }
          }
        } catch {
          if (controller.signal.aborted) {
            return;
          }
        }
      }
      if (!controller.signal.aborted) {
        set({ key, cards });
      }
    }
    load();
    return () => controller.abort();
  }, [key]);
  return result?.key === key ? result.cards : undefined;
}
const money: Record<string, string> = {
  "643": "RUB",
  "840": "USD",
  "978": "EUR",
  "156": "CNY",
};
const day = (v: unknown) =>
  typeof v === "number"
    ? new Date(v * 1000).toLocaleDateString("ru", { timeZone: "UTC" })
    : String(v || "—");
export function Deal({ card }: { card?: Card }) {
  if (!card) {
    return <>{t`Нет описания`}</>;
  }
  const products: Record<string, string> = {
    mortgage: t`Ипотека`,
    consumer_loans: t`Потребительский кредит`,
    car_loans: t`Автокредит`,
    loans_corporate: t`Корпоративный кредит`,
    deposits_individual: t`Вклад физлица`,
    deposits_corporate: t`Депозит юрлица`,
  };
  const kinds: Record<string, string> = {
    "1": t`Аннуитет`,
    "2": "RGM",
    "3": "SIMPLE",
    ANN: t`Аннуитет`,
  };
  const rates: Record<string, string> = {
    "1": t`Фиксированная`,
    "2": t`Плавающая`,
    FIXED: t`Фиксированная`,
    FLOAT: t`Плавающая`,
  };
  const kind = String(card.discriminator || "—");
  const ccy = String(card.currency_id || "");
  const rate = card.interest_rate;
  const pct =
    rate != null && rate !== ""
      ? Number(rate).toLocaleString("ru", {
          style: "percent",
          maximumFractionDigits: 6,
        })
      : "";
  const amount = card.current_principal_amt;
  return (
    <div className={S.dealInfo}>
      <b>
        {[kinds[kind] || kind, products[String(card.product)] || card.product]
          .filter(Boolean)
          .join(" · ")}
      </b>
      <span>
        {t`Долг на отчётную дату ·`}{" "}
        {amount != null && amount !== ""
          ? Number(amount).toLocaleString("ru", {
              maximumFractionDigits: 8,
            })
          : "—"}{" "}
        {money[ccy] || ccy} {t`· до`} {day(card.maturity_dttm)}
      </span>
      <span>
        {rates[String(card.rate_type_cd)] || card.rate_type_cd?.toString()}{" "}
        {pct}
        {!!card.sub_rate_type_cd && " " + t`· Субсидия`}
      </span>
    </div>
  );
}
