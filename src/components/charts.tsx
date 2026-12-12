"use client";

import { ChartColumn, Copy, Download, Table2 } from "lucide-react";
import { createContext, isValidElement, useContext, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { copyText, downloadCsv, slug, toCsv } from "@/lib/csv";
import { cx } from "./ui";

/** Pages for administrators turn this on so every ChartCard offers CSV export. */
export const CsvExportContext = createContext<{ enabled: boolean; prefix: string; notify?: (msg: string) => void }>({ enabled: false, prefix: "passsmart" });

function plain(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plain).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return plain(node.props.children);
  return "";
}

export function tableToCsv(spec: TableSpec) {
  return toCsv(
    spec.columns.map((c) => c.label),
    spec.rows.map((r) => spec.columns.map((c) => plain(r[c.key]))),
  );
}

export function CsvButtons({ spec, name }: { spec: TableSpec; name: string }) {
  const ctx = useContext(CsvExportContext);
  if (!ctx.enabled) return null;
  const file = `${ctx.prefix}-${slug(name)}.csv`;
  return (
    <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5">
      <button
        type="button"
        title="Download CSV"
        aria-label={`Download ${name} as CSV`}
        className="grid size-7 place-items-center rounded-md text-ink-3 hover:bg-white hover:text-ink"
        onClick={() => {
          const ok = downloadCsv(file, tableToCsv(spec));
          ctx.notify?.(ok ? `Downloaded ${file}` : "Download blocked here. Use Copy CSV instead.");
        }}
      >
        <Download className="size-3.5" />
      </button>
      <button
        type="button"
        title="Copy CSV"
        aria-label={`Copy ${name} as CSV`}
        className="grid size-7 place-items-center rounded-md text-ink-3 hover:bg-white hover:text-ink"
        onClick={async () => {
          const ok = await copyText(tableToCsv(spec));
          ctx.notify?.(ok ? `Copied ${spec.rows.length} rows as CSV` : "Clipboard unavailable in this browser.");
        }}
      >
        <Copy className="size-3.5" />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Shared pieces                                                       */
/* ------------------------------------------------------------------ */

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => setWidth(Math.floor(entries[0].contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const top = Math.ceil(max / step - 1e-9) * step;
  const ticks: number[] = [];
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Number(v.toFixed(6)));
  return ticks;
}

export interface Series {
  id: string;
  label: string;
  color: string;
  values: (number | null)[];
}

export interface TableSpec {
  columns: { key: string; label: string; align?: "left" | "right" }[];
  rows: Record<string, ReactNode>[];
}

export function LegendItem({ color, label, shape = "rect" }: { color: string; label: string; shape?: "rect" | "line" | "dash" }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-2">
      {shape === "rect" && <span className="size-2.5 rounded-[3px]" style={{ background: color }} aria-hidden />}
      {shape === "line" && <span className="h-0.5 w-3.5 rounded-full" style={{ background: color }} aria-hidden />}
      {shape === "dash" && (
        <svg width="16" height="4" aria-hidden>
          <line x1="0" y1="2" x2="16" y2="2" stroke={color} strokeWidth="1.5" strokeDasharray="4 3" />
        </svg>
      )}
      {label}
    </span>
  );
}

export function DataTable({ spec, caption }: { spec: TableSpec; caption?: string }) {
  return (
    <div className="max-h-80 overflow-auto rounded-xl border border-line scroll-thin">
      <table className="w-full border-collapse text-[13px]">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead className="sticky top-0 bg-canvas">
          <tr>
            {spec.columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx("border-b border-line px-3 py-2 font-semibold text-ink-2", c.align === "right" ? "text-right" : "text-left")}
              >
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {spec.rows.map((r, i) => (
            <tr key={i} className="border-b border-line last:border-0">
              {spec.columns.map((c) => (
                <td key={c.key} className={cx("tabular px-3 py-1.5 text-ink", c.align === "right" ? "text-right" : "text-left")}>
                  {r[c.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Card with a Chart / Table toggle so every value is reachable without hovering. */
export function ChartCard({
  title,
  subtitle,
  legend,
  table,
  children,
  footnote,
  className,
  action,
}: {
  title: string;
  subtitle?: ReactNode;
  legend?: ReactNode;
  table: TableSpec;
  children: ReactNode;
  footnote?: ReactNode;
  className?: string;
  action?: ReactNode;
}) {
  const [mode, setMode] = useState<"chart" | "table">("chart");
  return (
    <section className={cx("min-w-0 rounded-2xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(16,37,79,0.05)]", className)}>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-display text-[15px] font-semibold text-ink">{title}</h2>
          {subtitle && <p className="mt-0.5 text-[13px] text-ink-3">{subtitle}</p>}
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {action}
          <CsvButtons spec={table} name={title} />
          <div className="inline-flex rounded-lg border border-line bg-canvas p-0.5" role="radiogroup" aria-label={`${title} view`}>
            {(["chart", "table"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                aria-label={m === "chart" ? "Chart view" : "Table view"}
                title={m === "chart" ? "Chart view" : "Table view"}
                onClick={() => setMode(m)}
                className={cx(
                  "grid size-7 place-items-center rounded-md transition-colors",
                  mode === m ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-ink-3 hover:text-ink",
                )}
              >
                {m === "chart" ? <ChartColumn className="size-3.5" /> : <Table2 className="size-3.5" />}
              </button>
            ))}
          </div>
        </div>
      </header>
      {legend && mode === "chart" && <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5">{legend}</div>}
      <div className="mt-3">{mode === "chart" ? children : <DataTable spec={table} caption={title} />}</div>
      {footnote && <p className="mt-3 text-xs text-ink-3">{footnote}</p>}
    </section>
  );
}

function Tooltip({ x, width, children }: { x: number; width: number; children: ReactNode }) {
  const flip = x > width - 170;
  return (
    <div
      className="pointer-events-none absolute top-1 z-10 min-w-[140px] rounded-lg border border-line bg-white px-3 py-2 text-xs shadow-lg"
      style={{ left: flip ? undefined : x + 12, right: flip ? width - x + 12 : undefined }}
    >
      {children}
    </div>
  );
}

function TooltipRow({ color, label, value, dashed }: { color: string; label: string; value: string; dashed?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      {dashed ? (
        <svg width="12" height="4" aria-hidden>
          <line x1="0" y1="2" x2="12" y2="2" stroke={color} strokeWidth="1.5" strokeDasharray="3 2" />
        </svg>
      ) : (
        <span className="h-0.5 w-3 rounded-full" style={{ background: color }} aria-hidden />
      )}
      <span className="tabular font-semibold text-ink">{value}</span>
      <span className="text-ink-3">{label}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Line chart — crosshair finds the X, one tooltip lists every series  */
/* ------------------------------------------------------------------ */

export function LineChart({
  x,
  series,
  height = 220,
  yMax,
  yFormat = (v) => String(v),
  xFormat,
  xTickCount = 6,
  refLines = [],
  dashedSeries = [],
  area = false,
  endLabels = false,
  ariaLabel,
}: {
  x: number[];
  series: Series[];
  height?: number;
  yMax?: number;
  yFormat?: (v: number) => string;
  xFormat: (x: number) => string;
  xTickCount?: number;
  refLines?: { value: number; label: string }[];
  dashedSeries?: string[];
  area?: boolean;
  endLabels?: boolean;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const gradientId = useId();
  const n = x.length;

  const dataMax = Math.max(0, ...series.flatMap((s) => s.values.filter((v): v is number => v != null)), ...refLines.map((r) => r.value));
  const ticks = niceTicks(yMax ?? dataMax * 1.08, 4);
  const top = ticks[ticks.length - 1];

  // Narrow plots drop the end labels (the legend still names every series) so the data keeps its width.
  const showEndLabels = endLabels && width >= 440;
  const m = { l: 40, r: showEndLabels ? 96 : 14, t: 10, b: 26 };
  const w = Math.max(0, width - m.l - m.r);
  const h = height - m.t - m.b;
  const sx = (i: number) => m.l + (n <= 1 ? w / 2 : (i / (n - 1)) * w);
  const sy = (v: number) => m.t + h - (v / top) * h;

  const xTicks: number[] = [];
  if (n > 1) {
    const longest = Math.max(...x.map((v) => xFormat(v).length));
    const fit = Math.max(2, Math.floor(w / (longest * 6.5 + 18)) + 1);
    const count = Math.min(xTickCount, fit);
    const step = Math.max(1, Math.ceil((n - 1) / (count - 1)));
    for (let i = 0; i < n; i += step) xTicks.push(i);
  }

  const pathFor = (values: (number | null)[]) => {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (v == null) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i = Math.round(((px - m.l) / Math.max(1, w)) * (n - 1));
    setHover(Math.max(0, Math.min(n - 1, i)));
  };

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight") setHover((h0) => Math.min(n - 1, (h0 ?? -1) + 1));
    if (e.key === "ArrowLeft") setHover((h0) => Math.max(0, (h0 ?? n) - 1));
    if (e.key === "Escape") setHover(null);
  };

  // End labels: only when they sit well apart, otherwise the legend carries identity.
  const ends = series
    .map((s) => {
      let idx = s.values.length - 1;
      while (idx >= 0 && s.values[idx] == null) idx--;
      return idx >= 0 ? { s, y: sy(s.values[idx] as number), v: s.values[idx] as number } : null;
    })
    .filter(Boolean) as { s: Series; y: number; v: number }[];
  const sortedEnds = [...ends].sort((a, b) => a.y - b.y);
  const endsApart = sortedEnds.every((e, i) => i === 0 || e.y - sortedEnds[i - 1].y >= 14);

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          className="block overflow-visible outline-none focus-visible:outline-2 focus-visible:outline-brand-500"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
        >
          {area && series[0] && (
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={series[0].color} stopOpacity={0.14} />
                <stop offset="100%" stopColor={series[0].color} stopOpacity={0.02} />
              </linearGradient>
            </defs>
          )}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.l} x2={m.l + w} y1={sy(t)} y2={sy(t)} stroke={t === 0 ? "var(--color-axis)" : "var(--color-grid)"} strokeWidth={1} />
              <text x={m.l - 8} y={sy(t)} dy="0.32em" textAnchor="end" className="tabular fill-ink-3 text-[11px]">
                {yFormat(t)}
              </text>
            </g>
          ))}
          {xTicks.map((i) => (
            <text key={i} x={sx(i)} y={height - 6} textAnchor="middle" className="tabular fill-ink-3 text-[11px]">
              {xFormat(x[i])}
            </text>
          ))}
          {area && series[0] && (
            <path
              d={`${pathFor(series[0].values)}L${sx(n - 1)},${sy(0)}L${sx(0)},${sy(0)}Z`}
              fill={`url(#${gradientId})`}
              stroke="none"
            />
          )}
          {series.map((s) => (
            <path
              key={s.id}
              d={pathFor(s.values)}
              fill="none"
              stroke={s.color}
              strokeWidth={dashedSeries.includes(s.id) ? 1.5 : 2}
              strokeDasharray={dashedSeries.includes(s.id) ? "6 4" : undefined}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {refLines.map((r) => (
            <g key={r.label}>
              <line
                x1={m.l}
                x2={m.l + w}
                y1={sy(r.value)}
                y2={sy(r.value)}
                stroke="var(--color-ink-3)"
                strokeWidth={1.5}
                strokeDasharray="6 4"
              />
              <text x={m.l + w - 4} y={sy(r.value) - 5} textAnchor="end" className="fill-ink-2 text-[11px] font-medium">
                {r.label}
              </text>
            </g>
          ))}
          {showEndLabels &&
            endsApart &&
            ends.map((e) => (
              <g key={e.s.id}>
                <circle cx={sx(n - 1)} cy={e.y} r={4} fill={e.s.color} stroke="white" strokeWidth={2} />
                <text x={sx(n - 1) + 9} y={e.y} dy="0.32em" className="fill-ink-2 text-[11px] font-medium">
                  {e.s.label}
                </text>
              </g>
            ))}
          {hover != null && (
            <g>
              <line x1={sx(hover)} x2={sx(hover)} y1={m.t} y2={m.t + h} stroke="var(--color-axis)" strokeWidth={1} />
              {series.map((s) =>
                s.values[hover] == null ? null : (
                  <circle key={s.id} cx={sx(hover)} cy={sy(s.values[hover] as number)} r={4} fill={s.color} stroke="white" strokeWidth={2} />
                ),
              )}
            </g>
          )}
        </svg>
      )}
      {hover != null && width > 0 && (
        <Tooltip x={sx(hover)} width={width}>
          <div className="mb-1 font-semibold text-ink-2">{xFormat(x[hover])}</div>
          {series.map((s) =>
            s.values[hover] == null ? null : (
              <TooltipRow
                key={s.id}
                color={s.color}
                label={s.label}
                value={yFormat(s.values[hover] as number)}
                dashed={dashedSeries.includes(s.id)}
              />
            ),
          )}
        </Tooltip>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Column chart — grouped, thin, rounded data-end, 2px surface gaps    */
/* ------------------------------------------------------------------ */

function columnPath(x: number, y: number, w: number, h: number, r = 4) {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

export function ColumnChart({
  categories,
  series,
  height = 220,
  yFormat = (v) => String(v),
  labelMax = true,
  ariaLabel,
  highlight,
}: {
  categories: string[];
  series: Series[];
  height?: number;
  yFormat?: (v: number) => string;
  /** Direct-label the tallest column (selective labelling). */
  labelMax?: boolean;
  ariaLabel: string;
  /** Category index to emphasise (others stay full color; this one gets its label). */
  highlight?: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<number | null>(null);
  const n = categories.length;
  const k = series.length;

  const dataMax = Math.max(0, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
  const ticks = niceTicks(dataMax * 1.12, 4);
  const top = ticks[ticks.length - 1];
  const m = { l: 40, r: 8, t: 16, b: 26 };
  const w = Math.max(0, width - m.l - m.r);
  const h = height - m.t - m.b;
  const band = n ? w / n : 0;
  const barW = Math.max(3, Math.min(24, (band * 0.72 - (k - 1) * 2) / k));
  const groupW = barW * k + (k - 1) * 2;
  const sy = (v: number) => m.t + h - (v / top) * h;

  let maxCat = -1;
  let maxVal = -1;
  if (k === 1) {
    series[0].values.forEach((v, i) => {
      if ((v ?? 0) > maxVal) {
        maxVal = v ?? 0;
        maxCat = i;
      }
    });
  }
  const labelled = highlight ?? (labelMax ? maxCat : -1);
  const longest = Math.max(1, ...categories.map((c) => c.length));
  const skip = Math.max(1, Math.ceil((longest * 6.5 + 10) / Math.max(1, band)));

  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight") setHover((h0) => Math.min(n - 1, (h0 ?? -1) + 1));
    if (e.key === "ArrowLeft") setHover((h0) => Math.max(0, (h0 ?? n) - 1));
    if (e.key === "Escape") setHover(null);
  };

  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={ariaLabel}
          tabIndex={0}
          className="block outline-none focus-visible:outline-2 focus-visible:outline-brand-500"
          onKeyDown={onKey}
          onBlur={() => setHover(null)}
          onPointerLeave={() => setHover(null)}
        >
          {ticks.map((t) => (
            <g key={t}>
              <line x1={m.l} x2={m.l + w} y1={sy(t)} y2={sy(t)} stroke={t === 0 ? "var(--color-axis)" : "var(--color-grid)"} />
              <text x={m.l - 8} y={sy(t)} dy="0.32em" textAnchor="end" className="tabular fill-ink-3 text-[11px]">
                {yFormat(t)}
              </text>
            </g>
          ))}
          {categories.map((c, i) => {
            const gx = m.l + i * band + (band - groupW) / 2;
            const dim = hover != null && hover !== i;
            return (
              <g key={c} opacity={dim ? 0.55 : 1} style={{ transition: "opacity 120ms" }}>
                {series.map((s, j) => {
                  const v = s.values[i] ?? 0;
                  const y = sy(v);
                  return <path key={s.id} d={columnPath(gx + j * (barW + 2), y, barW, m.t + h - y)} fill={s.color} />;
                })}
                {i === labelled && k === 1 && (
                  <text
                    x={gx + barW / 2}
                    y={sy(series[0].values[i] ?? 0) - 5}
                    textAnchor="middle"
                    className="tabular fill-ink text-[11px] font-semibold"
                  >
                    {yFormat(series[0].values[i] ?? 0)}
                  </text>
                )}
                {i % skip === 0 && (
                  <text x={m.l + i * band + band / 2} y={height - 6} textAnchor="middle" className="fill-ink-3 text-[11px]">
                    {c}
                  </text>
                )}
                <rect
                  x={m.l + i * band}
                  y={m.t}
                  width={band}
                  height={h}
                  fill="transparent"
                  onPointerEnter={() => setHover(i)}
                  onPointerMove={() => setHover(i)}
                />
              </g>
            );
          })}
        </svg>
      )}
      {hover != null && width > 0 && (
        <Tooltip x={m.l + hover * band + band / 2} width={width}>
          <div className="mb-1 font-semibold text-ink-2">{categories[hover]}</div>
          {series.map((s) => (
            <div key={s.id} className="flex items-center gap-2 py-0.5">
              <span className="size-2.5 rounded-[3px]" style={{ background: s.color }} aria-hidden />
              <span className="tabular font-semibold text-ink">{yFormat(s.values[hover] ?? 0)}</span>
              <span className="text-ink-3">{s.label}</span>
            </div>
          ))}
        </Tooltip>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Heatmap — sequential single-hue ramp (blue), light → dark           */
/* ------------------------------------------------------------------ */

const BLUE_RAMP = ["#cce3fd", "#b6d5f8", "#9dc8f7", "#84b9f3", "#6aabf1", "#519ced", "#338ced", "#257de0", "#2370cd", "#1b64be", "#1757ac", "#0f4a96", "#0e3d7e"];

export function rampColor(t: number) {
  const i = Math.max(0, Math.min(BLUE_RAMP.length - 1, Math.round(t * (BLUE_RAMP.length - 1))));
  return { fill: BLUE_RAMP[i], ink: i >= 6 ? "#ffffff" : "#0b0b0b" };
}

export function Heatmap({
  rows,
  cols,
  values,
  format,
  compactFormat,
  ariaLabel,
  legendLabel,
}: {
  rows: { id: string; label: ReactNode; short?: string }[];
  cols: string[];
  values: number[][];
  format: (v: number) => string;
  compactFormat?: (v: number) => string;
  ariaLabel: string;
  legendLabel: string;
}) {
  const flat = values.flat();
  const min = Math.min(...flat);
  const max = Math.max(...flat);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>();
  // Phones: short row labels, a narrower label column and values without units (the legend carries the unit).
  const compact = width > 0 && width < 480;
  const show = (v: number) => (compact && compactFormat ? compactFormat(v) : format(v));
  return (
    <div role="img" aria-label={ariaLabel} ref={ref}>
      <div
        className="grid gap-[2px]"
        style={{ gridTemplateColumns: `${compact ? "minmax(44px,auto)" : "minmax(92px,auto)"} repeat(${cols.length}, minmax(0,1fr))` }}
      >
        <span />
        {cols.map((c) => (
          <span key={c} className={cx("truncate pb-1 text-center font-medium text-ink-3", compact ? "text-[10px]" : "text-[11px]")}>
            {compact && c.length > 3 ? c.slice(0, 1) : c}
          </span>
        ))}
        {rows.map((r, i) => (
          <div key={r.id} className="contents">
            <span className="flex items-center pr-2 text-xs font-medium text-ink-2">{compact && r.short ? r.short : r.label}</span>
            {cols.map((c, j) => {
              const v = values[i][j];
              const { fill, ink } = rampColor(max > min ? (v - min) / (max - min) : 0.5);
              const active = hover && hover[0] === i && hover[1] === j;
              return (
                <button
                  key={c}
                  type="button"
                  aria-label={`${typeof r.label === "string" ? r.label : r.id}, ${c}: ${format(v)}`}
                  onPointerEnter={() => setHover([i, j])}
                  onPointerLeave={() => setHover(null)}
                  onFocus={() => setHover([i, j])}
                  onBlur={() => setHover(null)}
                  className={cx(
                    "tabular h-10 rounded-[4px] font-semibold transition-[filter]",
                    compact ? "text-[10px]" : "text-[11px]",
                    active && "brightness-110 ring-2 ring-navy-800 ring-offset-1",
                  )}
                  style={{ background: fill, color: ink }}
                >
                  {show(v)}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2 text-[11px] text-ink-3">
        <span>{legendLabel}</span>
        <span className="tabular">{format(min)}</span>
        <span className="h-2 w-28 rounded-full" style={{ background: `linear-gradient(90deg, ${BLUE_RAMP[0]}, ${BLUE_RAMP[6]}, ${BLUE_RAMP[12]})` }} aria-hidden />
        <span className="tabular">{format(max)}</span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sparkline                                                           */
/* ------------------------------------------------------------------ */

export function Sparkline({
  values,
  baseline,
  color,
  height = 40,
  max,
  ariaLabel,
}: {
  values: number[];
  baseline?: number[];
  color: string;
  height?: number;
  max?: number;
  ariaLabel: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const top = Math.max(1, max ?? Math.max(...values, ...(baseline ?? [0])) * 1.1);
  const n = values.length;
  const sx = (i: number) => (n <= 1 ? width / 2 : (i / (n - 1)) * (width - 6) + 3);
  const sy = (v: number) => height - 3 - (v / top) * (height - 6);
  const line = (vs: number[]) => vs.map((v, i) => `${i ? "L" : "M"}${sx(i).toFixed(1)},${sy(v).toFixed(1)}`).join("");
  return (
    <div ref={ref} className="w-full" style={{ height }} role="img" aria-label={ariaLabel}>
      {width > 0 && n > 0 && (
        <svg width={width} height={height} className="block overflow-visible">
          {baseline && <path d={line(baseline)} fill="none" stroke="var(--color-ink-3)" strokeWidth={1.25} strokeDasharray="4 3" />}
          <path d={`${line(values)}L${sx(n - 1)},${height}L${sx(0)},${height}Z`} fill={color} opacity={0.1} />
          <path d={line(values)} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          <circle cx={sx(n - 1)} cy={sy(values[n - 1])} r={3.5} fill={color} stroke="white" strokeWidth={2} />
        </svg>
      )}
    </div>
  );
}
