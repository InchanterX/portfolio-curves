import { strToU8, zipSync } from "fflate";
import { useState } from "react";
import { t } from "ttag";

import type { Curves } from "metabase-types/guards/irrbb";

import S from "./PortfolioPage.module.css";
type Cell = number | string;
// One sheet with numeric cells so rates and factors can be used in formulas.
function workbook(rows: Cell[][]) {
  const rel =
    "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const sheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const links = (type: string, target: string) =>
    strToU8(
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`,
    );
  const data = rows
    .map(
      (row) =>
        "<row>" +
        row
          .map((v) =>
            typeof v === "number"
              ? `<c><v>${v}</v></c>`
              : `<c t="inlineStr"><is><t>${v.replaceAll("&", "&amp;").replaceAll("<", "&lt;")}</t></is></c>`,
          )
          .join("") +
        "</row>",
    )
    .join("");
  return zipSync({
    "[Content_Types].xml": strToU8(
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/rates.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    ),
    "_rels/.rels": links("officeDocument", "xl/workbook.xml"),
    "xl/workbook.xml": strToU8(
      `<workbook xmlns="${sheet}" xmlns:r="${rel}"><sheets><sheet name="Кривые" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": links("worksheet", "worksheets/rates.xml"),
    "xl/worksheets/rates.xml": strToU8(
      `<worksheet xmlns="${sheet}"><cols><col min="1" max="9" width="23" customWidth="1"/></cols><sheetData>${data}</sheetData></worksheet>`,
    ),
  });
}
export function save(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const fmt = (n: number) => n.toLocaleString("ru", { maximumFractionDigits: 4 });
export function Market({ data }: { data: Curves }) {
  const lines = [
    ["base", t`Базовая`, "var(--mb-color-accent4)"],
    ["parallel_up", t`Параллельный ↑`, "var(--mb-color-core-brand)"],
    ["parallel_down", t`Параллельный ↓`, "var(--mb-color-core-brand)"],
    ["short_up", t`Короткие ↑`, "var(--mb-color-accent5)"],
    ["short_down", t`Короткие ↓`, "var(--mb-color-accent5)"],
    ["steepener", t`Рост наклона`, "var(--mb-color-accent7)"],
    ["flattener", t`Спад наклона`, "var(--mb-color-accent7)"],
    ["source", t`Котировки ЦБ`, "var(--mb-color-text-secondary)"],
  ];
  const [hidden, setHidden] = useState(["source"]);
  const [table, toggle] = useState(false);
  const [hover, point] = useState<number>();
  const { market, rows } = data;
  const series = lines.map(([id, label, color], index) => ({
    id,
    label,
    color,
    dash: index > 0 && index % 2 === 0 ? "7 5" : undefined,
    values:
      id === "source"
        ? market.zcyc_percent.map(([t, r]) => ({
            t,
            r,
            df: Math.exp((-t * r) / 100),
          }))
        : rows
            .filter((v) => v.scenario_code === id)
            .map((v) => ({
              t: +v.tenor_years.toFixed(4),
              r: (-100 * Math.log(v.df / 100)) / v.tenor_years,
              df: v.df / 100,
            }))
            .sort((a, b) => a.t - b.t),
  }));
  const visible = series.filter((s) => !hidden.includes(s.id));
  const all = visible.flatMap((s) => s.values);
  if (!all.length) {
    return <p>{t`Нет рыночных данных`}</p>;
  }
  const min = Math.floor(Math.min(...all.map((v) => v.r)) / 2) * 2;
  const max = Math.max(
    min + 2,
    Math.ceil(Math.max(...all.map((v) => v.r)) / 2) * 2,
  );
  const end = Math.max(...all.map((v) => v.t));
  const x = (t: number) => 44 + 682 * Math.sqrt(t / end);
  const y = (r: number) => 14 + (218 * (max - r)) / (max - min);
  const tenors = [...new Set(all.map((v) => v.t))].sort((a, b) => a - b);
  const active =
    hover === undefined
      ? undefined
      : tenors.reduce((a, b) =>
          Math.abs(x(a) - hover) < Math.abs(x(b) - hover) ? a : b,
        );
  const shocks = market.stress_pp;
  function download(excel: boolean) {
    const values: Cell[][] = [
      [
        t`Дата`,
        t`Сценарий`,
        t`Лет`,
        t`Ставка, %`,
        t`Дисконт-фактор`,
        t`Параллельный, п.п.`,
        t`Короткий, п.п.`,
        t`Длинный, п.п.`,
      ],
      ...series
        .slice(0, 7)
        .flatMap((s) =>
          s.values.map((v) => [
            market.report_date,
            s.label,
            v.t,
            v.r,
            v.df,
            shocks.parallel,
            shocks.short,
            shocks.long,
          ]),
        ),
    ];
    const blob = excel
      ? new Blob([new Uint8Array(workbook(values))], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        })
      : new Blob(
          [
            "\ufeff" +
              values
                .map((row) =>
                  row.map((v) => String(v).replace(".", ",")).join(";"),
                )
                .join("\r\n"),
          ],
          { type: "text/csv;charset=utf-8" },
        );
    save(blob, "curves_" + market.report_date + (excel ? ".xlsx" : ".csv"));
  }
  return (
    <section className={S.market}>
      <div className={S.heading}>
        <div>
          <small>
            {t`РУБЛЬ ·`} {series[0].values.length} {t`СРОКОВ`}
          </small>
          <h2>{t`Кривые доходности`}</h2>
        </div>
        <div className={S.switch}>
          {[t`График`, t`Таблица`].map((v, i) => (
            <button
              key={v}
              aria-pressed={table === !!i}
              onClick={() => toggle(!!i)}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      {table ? (
        <div className={S.marketGrid}>
          <table>
            <thead>
              <tr>
                <th>{t`Лет`}</th>
                {visible.map((s) => (
                  <th key={s.id}>
                    {s.label}
                    {t`, %`}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {tenors.map((t) => (
                <tr key={t}>
                  <td>{fmt(t)}</td>
                  {visible.map((s) => {
                    const val = s.values.find((v) => v.t === t);
                    return <td key={s.id}>{val ? fmt(val.r) : "—"}</td>;
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={S.plot} onPointerLeave={() => point(undefined)}>
          <svg
            viewBox="0 0 750 270"
            role="img"
            aria-label={t`Годовая доходность в процентах по срокам в годах`}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              point(((e.clientX - box.left) * 750) / box.width);
            }}
          >
            {Array.from(
              { length: 6 },
              (_, i) => min + ((max - min) * i) / 5,
            ).map((v) => (
              <g key={v}>
                <text x="35" y={y(v) + 4} textAnchor="end">
                  {fmt(v)}
                  {t`%`}
                </text>
                <path
                  d={`M44 ${y(v)}h682`}
                  stroke="var(--mb-color-border-neutral)"
                />
              </g>
            ))}
            {[0, 0.25, 1, 2, 3, 5, 7, 10, 15, 20, 25, 30]
              .filter((t) => t <= end)
              .map((t) => (
                <text x={x(t)} y="254" textAnchor="middle" key={t}>
                  {fmt(t)}
                </text>
              ))}
            {visible.map((s) => (
              <g key={s.id}>
                <polyline
                  stroke={s.color}
                  strokeWidth={s.id === "base" ? 3.3 : 2}
                  strokeDasharray={s.dash}
                  fill="none"
                  points={s.values.map((v) => x(v.t) + "," + y(v.r)).join(" ")}
                />
                {s.values
                  .filter((v) => v.t === active || s.id === "source")
                  .map((v) => (
                    <circle
                      key={v.t}
                      cx={x(v.t)}
                      cy={y(v.r)}
                      r="4"
                      fill={s.color}
                    />
                  ))}
              </g>
            ))}
            {active != null && (
              <path
                d={`M${x(active)} 10v225`}
                stroke="var(--mb-color-text-secondary)"
                strokeDasharray="3 4"
              />
            )}
            <text x="390" y="269" textAnchor="middle">
              {t`Срок, лет`}
            </text>
          </svg>
          {active != null && (
            <div
              className={S.tip}
              style={x(active) > 380 ? { left: "8%" } : { right: "4%" }}
            >
              <b>
                {t`Срок, лет ·`} {fmt(active)}
              </b>
              {visible.map((s) => {
                const v = s.values.find((v) => v.t === active);
                return (
                  v && (
                    <div key={s.id}>
                      {s.label}{" "}
                      <b>
                        {fmt(v.r)}
                        {t`%`}
                      </b>
                    </div>
                  )
                );
              })}
            </div>
          )}
        </div>
      )}
      <div className={S.legend}>
        {series.map((s) => (
          <button
            key={s.id}
            aria-pressed={!hidden.includes(s.id)}
            disabled={visible.length === 1 && visible[0] === s}
            onClick={() => {
              point(undefined);
              setHidden(
                hidden.includes(s.id)
                  ? hidden.filter((x) => x !== s.id)
                  : [...hidden, s.id],
              );
            }}
          >
            <i
              style={{
                borderColor: s.color,
                borderTopStyle: s.dash ? "dashed" : "solid",
              }}
            />
            {s.label}
          </button>
        ))}
      </div>
      <footer>
        <a href={market.source} target="_blank" rel="noreferrer">
          {t`ЦБ РФ ↗`}
        </a>
        <small>
          {t`Шоки, п. п. · параллельный`} {shocks.parallel} {t`· короткий`}{" "}
          {shocks.short} {t`· длинный`} {shocks.long}
        </small>
        <nav>
          <button onClick={() => download(false)}>{t`CSV`}</button>
          <button onClick={() => download(true)}>{t`Excel`}</button>
        </nav>
      </footer>
    </section>
  );
}
