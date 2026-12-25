import fetchMock from "fetch-mock";

export function setupIrrbbEndpoints() {
  fetchMock.get("path:/dashboard/runs", {
    runs: [["abc", "test", "succeeded", "51", "2022-08-31", "2022-09-01"]],
    limits: { ordinary: 10000000 },
    storage: {
      free: 82 * 2 ** 30,
      reserve: 30 * 2 ** 30,
      cost: { ordinary: 131072 },
    },
    date: "2022-08-31",
    tables: ["public.cp_runs", "curated"],
  });
  const marketCurves = {
    market: {
      report_date: "2022-08-31",
      source: "https://www.cbr.ru/",
      stress_pp: { parallel: 4, short: 3, long: 2 },
      zcyc_percent: [[1, 10]],
    },
    rows: [{ scenario_code: "base", tenor_years: 1, df: 90 }],
  };
  fetchMock.get(
    "path:/api/market-curves",
    marketCurves,
    { name: "market-curves" },
  );
  fetchMock.get("path:/dashboard/table", {
    columns: ["deal_id"],
    rows: [["42"]],
    more: false,
  });
  fetchMock.post("path:/dashboard/generate", {
    status: 202,
    body: { snapshot: "test" },
  });
  fetchMock.get("path:/v1/runs/abc/summary", {
    revision: "r",
    import_status: "active",
    summary: { deals: 51, rows: 100, totals: [] },
  });
  fetchMock.get("path:/v1/runs/abc/details", {
    revision: "r",
    rows: [],
    next: "",
  });
}

export function setupCsvImportEndpoint({ invalid = false } = {}) {
  fetchMock.post(
    "path:/api/v1/calculations/import-csv",
    invalid
      ? {
          status: 400,
          body: {
            error: "validation_error",
            message: "Проверьте данные",
            details: ["Строка 2: нет номера сделки"],
          },
        }
      : {
          status: 200,
          body: {
            run_id: "csv-42",
            run_name: "Мой импорт",
            profile: "sample",
            status: "pending",
            deals_count_estimate: 1500,
            message: "Файл принят",
          },
        },
  );
}
