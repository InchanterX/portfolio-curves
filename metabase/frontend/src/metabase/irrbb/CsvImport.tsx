import { useState } from "react";
import { t } from "ttag";

import { Link } from "metabase/router";
import { irrbbUrl } from "metabase/urls/irrbb";
import { isRecord } from "metabase-types/guards/irrbb";

import { portfolioUrl } from "./origin";
import S from "./PortfolioPage.module.css";

type Result =
  | { kind: "error"; message: string }
  | {
      kind: "accepted";
      id: string;
      name: string;
      status: string;
      message: string;
      count?: number;
    };

async function importCsv(body: FormData): Promise<Result> {
  const response = await fetch(portfolioUrl("/api/v1/calculations/import-csv"), {
    method: "POST",
    body,
  });
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok || !isRecord(data)) {
    const message =
      isRecord(data) && typeof data.message === "string"
        ? data.message
        : t`Сервис импорта недоступен. Попробуйте позже.`;
    const details =
      isRecord(data) && Array.isArray(data.details)
        ? data.details.filter((line: unknown) => typeof line === "string")
        : [];
    return { kind: "error", message: [message, ...details].join("\n") };
  }
  if (
    typeof data.run_id !== "string" ||
    !data.run_id ||
    typeof data.status !== "string"
  ) {
    return {
      kind: "error",
      message: t`Сервис не подтвердил запуск. Проверьте историю расчётов.`,
    };
  }
  return {
    kind: "accepted",
    id: data.run_id,
    name: typeof data.run_name === "string" ? data.run_name : data.run_id,
    status: data.status === "pending" ? t`В очереди` : data.status,
    message: typeof data.message === "string" ? data.message : "",
    count:
      typeof data.deals_count_estimate === "number"
        ? data.deals_count_estimate
        : undefined,
  };
}

export function CsvImport() {
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File>();
  const [result, setResult] = useState<Result>();
  const invalid = file && (!/\.csv$/i.test(file.name) || !file.size);
  return (
    <section className={S.recent}>
      <h2>{t`Расчёт из файла`}</h2>
      <form
        onChange={() => setResult(undefined)}
        onSubmit={async (event) => {
          event.preventDefault();
          if (!file || invalid || busy) {
            return;
          }
          const form = event.currentTarget;
          const body = new FormData(form);
          body.set("file", file);
          for (const key of ["run_name", "profile"]) {
            const value = body.get(key);
            if (typeof value === "string" && value.trim()) {
              body.set(key, value.trim());
            } else {
              body.delete(key);
            }
          }
          setBusy(true);
          setResult(undefined);
          try {
            const response = await importCsv(body);
            setResult(response);
            if (response.kind === "accepted") {
              form.reset();
              setFile(undefined);
            }
          } catch {
            setResult({
              kind: "error",
              message: t`Не удалось получить ответ. Проверьте историю перед повторным запуском.`,
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          {t`Файл сделок (CSV)`}
          <input
            type="file"
            accept=".csv,text/csv"
            aria-required="true"
            disabled={busy}
            onChange={(event) => setFile(event.target.files?.[0])}
          />
        </label>
        <label>
          {t`Название расчёта`}
          <input
            name="run_name"
            placeholder={t`Автоматически`}
            disabled={busy}
          />
        </label>
        <label>
          {t`Профиль`}
          <input
            name="profile"
            placeholder={t`Необязательно`}
            disabled={busy}
          />
        </label>
        <button
          className={S.primary}
          type="submit"
          disabled={!file || invalid || busy}
        >
          {busy ? t`Загрузка…` : t`Загрузить и запустить расчёт`}
        </button>
      </form>
      {invalid && (
        <p role="alert">{t`Выберите непустой файл с расширением .csv`}</p>
      )}
      {result?.kind === "error" && (
        <p role="alert" className={S.importError}>
          {result.message}
        </p>
      )}
      {result?.kind === "accepted" && (
        <div role="status">
          <p>
            <strong>{result.name}</strong> · {result.status} · {t`ID`}{" "}
            {result.id}
            {result.count != null && (
              <>
                {" "}
                · {t`Оценка числа сделок`}: {result.count.toLocaleString("ru")}
              </>
            )}
          </p>
          {result.message && <p>{result.message}</p>}
          <Link to={irrbbUrl("history")}>{t`История расчётов`}</Link>
        </div>
      )}
    </section>
  );
}
