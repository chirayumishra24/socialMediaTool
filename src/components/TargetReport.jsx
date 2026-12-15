"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, RefreshCw } from "lucide-react";
import { getPresetWeek, shiftWeekBounds } from "@/lib/week-filter";

const PLATFORM_LABELS = { instagram: "Instagram", youtube: "YouTube" };
const STATUS_CELL = {
  achieved: "bg-emerald-50 text-emerald-800",
  "on-track": "bg-amber-50 text-amber-800",
  behind: "bg-rose-50 text-rose-800",
};

const STATUS_KEY = [
  { status: "achieved", label: "Target met" },
  { status: "on-track", label: "70% or more" },
  { status: "behind", label: "Below 70%" },
];
// Tells the two platforms apart at a glance.
const PLATFORM_CELL = { instagram: "bg-[#FCEBF4]", youtube: "bg-[#FDECEA]" };
const PLATFORM_TEXT = { instagram: "text-[#A3195B]", youtube: "text-[#B3140A]" };

const show = (v) => (typeof v === "number" ? v.toLocaleString("en-IN") : v);
const metricLabel = (row) => row.metricLabel.replace(/^followers\s+growth$/i, "Followers Growth");

// Fixed shares of the width, so the table always fits and text wraps instead.
const COLUMNS = [
  { title: "Brand", width: "w-[9%]" },
  { title: "Metric", width: "w-[11%]" },
  { title: "Weekly Target", width: "w-[7%]", target: true },
  { title: "Monthly Target", width: "w-[9%]", target: true },
  { title: "3-Month Target", width: "w-[9%]" },
  { title: "Year-End Target", width: "w-[13%]" },
  { title: "Unfollowers", width: "w-[10%]" },
  { title: "Boosted post (which and when)", width: "w-[14%]" },
  { title: "Average Weekly", width: "w-[9%]", period: "week" },
  { title: "Average Monthly", width: "w-[9%]", period: "month" },
];
const LINE = "border border-slate-300";

function Actual({ cell, removed = 0 }) {
  return (
    <>
      {cell.display == null ? <span className="text-sm font-normal text-slate-600">Not available</span> : show(cell.display)}
      {removed > 0 && <span className="block text-xs font-normal text-slate-700">{show(removed)} boosted, left out</span>}
    </>
  );
}

function BoostList({ boosts }) {
  if (!boosts.length) return <span className="text-slate-600">None found</span>;
  return (
    <ul className="space-y-2">
      {boosts.map((b) => (
        <li key={b.permalink || b.title}>
          {b.permalink ? (
            <a href={b.permalink} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-700 underline underline-offset-2 hover:text-indigo-900">
              {b.title || "View post"}
            </a>
          ) : b.title || "Post"}
          <span className="block text-slate-700">{b.dates}</span>
        </li>
      ))}
    </ul>
  );
}

function BlockTitle({ row }) {
  return (
    <>
      <span className="block text-base font-bold text-slate-900">{row.brandLabel}</span>
      <span className={`block text-sm font-semibold ${PLATFORM_TEXT[row.platform] || "text-slate-700"}`}>{PLATFORM_LABELS[row.platform]}</span>
    </>
  );
}

const orDash = (text) => text || <span className="text-slate-400" aria-hidden="true">–</span>;
const statusClass = (cell) => STATUS_CELL[cell.progress.status] || "text-slate-900";

/** One brand on one platform: its name spans the metric rows, as in the sheet. */
function Block({ rows, boosts }) {
  const text = `${LINE} px-2 py-2.5 xl:px-3`;
  return (
    <tbody className="border-b-2 border-slate-800 last:border-b-0">
      {rows.map((row, i) => (
        <tr key={row.id}>
          {i === 0 && (
            <th scope="rowgroup" rowSpan={rows.length} className={`${text} border-r-2 border-r-slate-800 text-left ${PLATFORM_CELL[row.platform] || "bg-slate-50"}`}>
              <BlockTitle row={row} />
            </th>
          )}
          <th scope="row" className={`${text} text-left font-semibold text-slate-900`}>{metricLabel(row)}</th>
          <td className={text}>{orDash(row.targets.weekly)}</td>
          <td className={text}>{orDash(row.targets.monthly)}</td>
          <td className={text}>{orDash(row.targets.quarter)}</td>
          <td className={text}>{orDash(row.targets.yearEnd)}</td>
          <td className={`${text} whitespace-pre-line`}>{orDash(row.unfollowers)}</td>
          {i === 0 && (
            <td rowSpan={rows.length} className={`${text} align-top`}>
              {row.platform === "instagram" ? <BoostList boosts={boosts} /> : orDash("")}
            </td>
          )}
          <td className={`${text} text-center text-sm font-bold tabular-nums xl:text-base ${statusClass(row.weekly)}`}><Actual cell={row.weekly} removed={row.removed} /></td>
          <td className={`${text} text-center text-sm font-bold tabular-nums xl:text-base ${statusClass(row.monthly)}`}><Actual cell={row.monthly} /></td>
        </tr>
      ))}
    </tbody>
  );
}

/** The same block for narrow screens, where ten columns can't fit. */
function BlockCard({ rows, boosts, report }) {
  const facts = (row) =>
    [
      ["Weekly Target", row.targets.weekly],
      ["Monthly Target", row.targets.monthly],
      ["3-Month Target", row.targets.quarter],
      ["Year-End Target", row.targets.yearEnd],
      ["Unfollowers", row.unfollowers],
    ].filter(([, value]) => value);
  return (
    <section className="overflow-hidden rounded-xl border-2 border-slate-800 bg-white text-sm text-slate-800">
      <h2 className={`border-b-2 border-slate-800 px-4 py-3 ${PLATFORM_CELL[rows[0].platform] || "bg-slate-50"}`}><BlockTitle row={rows[0]} /></h2>
      {rows.map((row) => (
        <div key={row.id} className="border-b border-slate-300 last:border-b-0">
          <h3 className="px-4 pt-3 font-bold text-slate-900">{metricLabel(row)}</h3>
          <dl className="grid grid-cols-2 gap-px border-y border-slate-300 bg-slate-300 mt-2">
            {[["Average Weekly", row.weekly, report.week, row.removed], ["Average Monthly", row.monthly, report.month, 0]].map(([title, cell, period, removed]) => (
              <div key={title} className="bg-white">
                <div className={`h-full px-4 py-2 ${statusClass(cell)}`}>
                  <dt className="text-xs text-slate-700">{title}, {period.label}</dt>
                  <dd className="text-base font-bold tabular-nums"><Actual cell={cell} removed={removed} /></dd>
                </div>
              </div>
            ))}
          </dl>
          <dl className="space-y-1 px-4 py-3">
            {facts(row).map(([title, value]) => (
              <div key={title} className="flex justify-between gap-4">
                <dt className="shrink-0 text-slate-600">{title}</dt>
                <dd className="whitespace-pre-line text-right">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
      {rows[0].platform === "instagram" && (
        <div className="border-t border-slate-300 px-4 py-3">
          <h3 className="pb-1 font-bold text-slate-900">Boosted post (which and when)</h3>
          <BoostList boosts={boosts} />
        </div>
      )}
    </section>
  );
}

/** The Target Dashboard matrix: same columns, same order as the sheet. */
function ReportTable({ report }) {
  const byKey = new Map();
  for (const row of report.rows) {
    const key = `${row.brandKey}:${row.platform}`;
    byKey.set(key, [...(byKey.get(key) || []), row]);
  }
  const blocks = [...byKey].map(([key, rows]) => ({ key, rows, boosts: report.boosts.filter((b) => b.brandKey === rows[0].brandKey) }));
  // The same caveat often covers several metrics of a block: say it once.
  const notes = blocks.flatMap(({ key, rows }) =>
    [...new Set(rows.flatMap((r) => r.notes || []))].map((text) => ({
      key: `${key}:${text}`,
      where: `${rows[0].brandLabel} ${PLATFORM_LABELS[rows[0].platform]}`,
      metrics: rows.filter((r) => r.notes?.includes(text)).map(metricLabel).join(", "),
      text,
    }))
  );

  return (
    <>
      <div className="hidden overflow-hidden rounded-xl border-2 border-slate-800 bg-white lg:block">
      <table className="-m-px w-[calc(100%+2px)] table-fixed border-collapse text-[0.8125rem] text-slate-800 [overflow-wrap:anywhere] xl:text-sm">
        <thead className="border-b-2 border-slate-800 bg-[#FFF2CC] text-slate-900">
          <tr>
            {COLUMNS.map((c) => (
              <th key={c.title} scope="col" className={`${c.width} border border-slate-400 px-2 py-3 text-center align-middle font-bold ${c.target ? "bg-[#FFE45C]" : ""}`}>
                {c.title}
                {c.period && <span className="block text-xs font-medium text-slate-700">{report[c.period].label}</span>}
              </th>
            ))}
          </tr>
        </thead>
        {blocks.map(({ key, rows, boosts }) => <Block key={key} rows={rows} boosts={boosts} />)}
      </table>
      </div>
      <div className="space-y-5 lg:hidden">
        {blocks.map(({ key, rows, boosts }) => <BlockCard key={key} rows={rows} boosts={boosts} report={report} />)}
      </div>
      {notes.length > 0 && (
        <section className="text-sm text-slate-700">
          <h2 className="font-bold text-slate-900">Notes</h2>
          <ul className="mt-1 space-y-1">
            {notes.map((n) => (
              <li key={n.key}><span className="font-semibold text-slate-900">{n.where}</span> ({n.metrics}): {n.text}</li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function StepButton({ label, disabled, onClick, children }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="grid size-11 place-items-center rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
    >
      {children}
    </button>
  );
}

function FilterChips({ legend, options, hidden, onToggle }) {
  return (
    <fieldset className="flex flex-wrap items-center gap-2">
      <legend className="sr-only">{legend}</legend>
      {options.map((o) => (
        <label key={o.id} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50">
          <input type="checkbox" checked={!hidden.includes(o.id)} onChange={() => onToggle(o.id)} className="size-4 accent-indigo-600" />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * The weekly target report: week picker, filters and tables. Used by /report
 * (signed in) and by shared links, which pass `maxWeeksBack` and no refresh.
 * @param {string} endpoint      GET url returning the report; `?week=` is added
 * @param {number} [maxWeeksBack] complete weeks a visitor may look back over
 * @param {(report: object|null) => React.ReactNode} [renderActions]
 */
export default function TargetReport({ endpoint, canRefresh = false, maxWeeksBack = null, renderActions }) {
  const [request, setRequest] = useState({ n: 0, week: null, refresh: false });
  const [result, setResult] = useState({ n: -1, report: null, error: "" });
  const [hidden, setHidden] = useState([]);
  const [bounds] = useState(() => ({ last: getPresetWeek("last").startDate, current: getPresetWeek("this").startDate }));

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (request.week) params.set("week", request.week);
    if (request.refresh) params.set("refresh", "true");
    fetch(`${endpoint}?${params}`, { signal: controller.signal })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.ok) throw new Error(data.error || "The report couldn't be loaded.");
        setResult({ n: request.n, report: data, error: "" });
      })
      .catch((err) => {
        if (!controller.signal.aborted) setResult((prev) => ({ ...prev, n: request.n, error: err.message }));
      });
    return () => controller.abort();
  }, [endpoint, request]);

  const loading = result.n !== request.n;
  const { report, error } = result;
  const load = (next) => setRequest((prev) => ({ n: prev.n + 1, week: prev.week, refresh: false, ...next }));
  const toggle = (id) => setHidden((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const start = request.week || bounds.last;
  const newest = maxWeeksBack ? bounds.last : bounds.current;
  const oldest = maxWeeksBack ? shiftWeekBounds(bounds.last, -(maxWeeksBack - 1)).startDate : null;
  const step = (delta) => load({ week: shiftWeekBounds(start, delta).startDate });

  const platforms = report ? Object.keys(PLATFORM_LABELS).filter((p) => report.rows.some((r) => r.platform === p)) : [];
  const rows = report ? report.rows.filter((r) => !hidden.includes(r.brandKey) && !hidden.includes(r.platform)) : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <StepButton label="Previous week" disabled={loading || (oldest && start <= oldest)} onClick={() => step(-1)}>
            <ChevronLeft className="size-5" />
          </StepButton>
          <p className="min-w-40 text-center text-sm font-semibold text-slate-900" aria-live="polite">
            {shiftWeekBounds(start, 0).label}
          </p>
          <StepButton label="Next week" disabled={loading || start >= newest} onClick={() => step(1)}>
            <ChevronRight className="size-5" />
          </StepButton>
        </div>
        {report?.brands.length > 1 && (
          <FilterChips legend="Branches" options={report.brands.map((b) => ({ id: b.brandKey, label: b.label }))} hidden={hidden} onToggle={toggle} />
        )}
        {platforms.length > 1 && (
          <FilterChips legend="Platforms" options={platforms.map((p) => ({ id: p, label: PLATFORM_LABELS[p] }))} hidden={hidden} onToggle={toggle} />
        )}
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {canRefresh && (
            <button
              type="button"
              disabled={loading}
              onClick={() => load({ refresh: true })}
              className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`size-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </button>
          )}
          {renderActions?.(report)}
        </div>
      </div>

      {error && !loading && (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>
      )}

      {!report && loading && (
        <p className="flex items-center gap-2 py-16 text-sm text-slate-600">
          <Loader2 className="size-4 animate-spin" /> Loading the report. The first load of a week can take up to a minute.
        </p>
      )}

      {/* A failed week must not leave another week's numbers under its label. */}
      {report && (loading || !error) && (
        <div className={`space-y-5 ${loading ? "opacity-50" : ""}`} aria-busy={loading}>
          <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
          <p className="max-w-3xl text-sm text-slate-700">
            {!report.week.complete && "This week isn't over yet, so its numbers will still grow. "}
            Average Weekly leaves out boosted posts; Average Monthly covers 28 days and includes them.
          </p>
          <ul className="flex flex-wrap gap-2 text-xs font-semibold" aria-label="Colour key">
            {STATUS_KEY.map((k) => (
              <li key={k.status} className={`rounded-md border border-current px-2.5 py-1 ${STATUS_CELL[k.status]}`}>{k.label}</li>
            ))}
          </ul>
          </div>
          {report.warnings?.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              {report.warnings.map((w) => (
                <li key={`${w.brandKey}:${w.message}`}><span className="font-semibold">{w.brandLabel}:</span> {w.message}</li>
              ))}
            </ul>
          )}
          {rows.length ? (
            <ReportTable report={{ ...report, rows }} />
          ) : (
            <p className="text-sm text-slate-600">Tick at least one branch and one platform to see numbers.</p>
          )}
          <p className="text-sm text-slate-600">Data loaded {new Date(report.fetchedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.</p>
        </div>
      )}
    </div>
  );
}
