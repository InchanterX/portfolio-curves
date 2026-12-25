export type Run = [string, string, string, string, string, string];
export type Card = Record<string, unknown>;
export type Info = {
  runs: Run[];
  tables: string[];
  limits: Record<string, number>;
  date: string;
  storage: { cost: Record<string, number>; reserve: number; free: number };
};
export type Grid = { columns: string[]; rows: unknown[][]; more: boolean };
export type Curves = {
  market: {
    report_date: string;
    source: string;
    stress_pp: { parallel: number; short: number; long: number };
    zcyc_percent: [number, number][];
  };
  rows: { scenario_code: string; tenor_years: number; df: number }[];
};
type Total = {
  currency: string;
  scenario: string;
  bucket: string;
  npv: string;
  delta: string;
};
export type Report = {
  revision: string;
  import_status: string;
  summary: { deals: number; rows: number; totals: Total[] };
};
export type Page = {
  revision: string;
  rows: Record<string, string>[];
  next: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
export function errorMessage(value: unknown) {
  return isRecord(value) && typeof value.error === "string"
    ? value.error
    : undefined;
}
export function isGenerated(value: unknown): value is { snapshot: string } {
  return isRecord(value) && typeof value.snapshot === "string";
}
function isNumbers(value: unknown) {
  return isRecord(value) && Object.values(value).every(Number.isFinite);
}
export function isInfo(value: unknown): value is Info {
  return (
    isRecord(value) &&
    Array.isArray(value.runs) &&
    value.runs.every(
      (row: unknown) =>
        Array.isArray(row) &&
        row.length >= 6 &&
        typeof row[0] === "string" &&
        typeof row[1] === "string",
    ) &&
    Array.isArray(value.tables) &&
    value.tables.every((v: unknown) => typeof v === "string") &&
    typeof value.date === "string" &&
    isNumbers(value.limits) &&
    isRecord(value.storage) &&
    isNumbers(value.storage.cost) &&
    Number.isFinite(value.storage.free) &&
    Number.isFinite(value.storage.reserve)
  );
}
export function isGrid(value: unknown): value is Grid {
  return (
    isRecord(value) &&
    Array.isArray(value.columns) &&
    Array.isArray(value.rows) &&
    value.rows.every(Array.isArray) &&
    typeof value.more === "boolean"
  );
}
export function isCurves(value: unknown): value is Curves {
  return (
    isRecord(value) &&
    isRecord(value.market) &&
    typeof value.market.report_date === "string" &&
    typeof value.market.source === "string" &&
    Array.isArray(value.market.zcyc_percent) &&
    value.market.zcyc_percent.every(
      (point: unknown) =>
        Array.isArray(point) &&
        point.length === 2 &&
        Number.isFinite(point[0]) &&
        Number.isFinite(point[1]),
    ) &&
    isRecord(value.market.stress_pp) &&
    Number.isFinite(value.market.stress_pp.parallel) &&
    Number.isFinite(value.market.stress_pp.short) &&
    Number.isFinite(value.market.stress_pp.long) &&
    Array.isArray(value.rows) &&
    value.rows.every(
      (row: unknown) =>
        isRecord(row) &&
        typeof row.scenario_code === "string" &&
        Number.isFinite(row.tenor_years) &&
        Number.isFinite(row.df),
    )
  );
}
export function isReport(value: unknown): value is Report {
  return (
    isRecord(value) &&
    typeof value.revision === "string" &&
    isRecord(value.summary) &&
    Number.isFinite(value.summary.rows) &&
    Array.isArray(value.summary.totals) &&
    value.summary.totals.every(
      (row: unknown) => isRecord(row) && typeof row.delta === "string",
    )
  );
}
export function isPage(value: unknown): value is Page {
  return (
    isRecord(value) &&
    typeof value.revision === "string" &&
    Array.isArray(value.rows) &&
    value.rows.every(isRecord)
  );
}
