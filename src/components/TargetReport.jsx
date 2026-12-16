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
const STATUS_WORD = { achieved: "Met", "on-track": "Close", behind: "Below" };

const STATUS_KEY = [
  { status: "achieved", label: "Target met" },
  { status: "on-track", label: "Close to target" },
  { status: "behind", label: "Below target" },
];
// Tells the two platforms apart at a glance.
const PLATFORM_CELL = { instagram: "bg-[#FCEBF4]", youtube: "bg-[#FDECEA]" };
const PLATFORM_TEXT = { instagram: "text-[#A3195B]", youtube: "text-[#B3140A]" };
const FORMAT_LABELS = { reel: "Reel", carousel: "Carousel", static: "Static", long: "Long video", short: "Short" };
const POST_COLUMNS = {
  instagram: [["views", "Views"], ["likes", "Likes"], ["comments", "Comments"], ["saves", "Saves"], ["shares", "Shares"]],
  youtube: [["views", "Views"], ["likes", "Likes"], ["comments", "Comments"]],
};

const show = (v) => (typeof v === "number" ? v.toLocaleString("en-IN") : v);
const metricLabel = (row) =>
  row.metricLabel.replace(/^followers\s+growth$/i, "Followers Growth").replace(/^impressions?$/i, "Views");
const signed = (n) => (n > 0 ? `+${show(n)}` : n < 0 ? `−${show(-n)}` : "0");
const postDate = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

// Fixed shares of the width, so the table always fits and text wraps instead.
const COLUMN_WIDTHS = ["8%", "9%", "5%", "6.75%", "7%", "5.5%", "5%", "6.75%", "7%", "5.5%", "7%", "8%", "8%", "11.5%"];
const LINE = "border border-slate-300";

const Dash = () => <span className="text-slate-400" aria-hidden="true">–</span>;
const orDash = (text) => text || <Dash />;
// Lets a range such as 8000-10000 wrap after its hyphen, not inside a number.
const targetText = (text) => orDash(text?.replace(/-/g, "-\u200b"));
const statusClass = (cell) => STATUS_CELL[cell.progress.status] || "text-slate-900";

/** The number achieved; why one is missing stays in the data notes. */
function Achieved({ cell }) {
  return cell.value == null ? <span className="text-xs font-normal text-slate-600">Not available</span> : <span className="whitespace-nowrap">{show(cell.value)}</span>;
}

function Difference({ cell }) {
  if (cell.difference == null) return <Dash />;
  return <span className={cell.difference < 0 ? "text-rose-700" : "text-emerald-700"}>{signed(cell.difference)}</span>;
}

/** Target vs actual for one period, in a word. */
function Verdict({ cell }) {
  const word = STATUS_WORD[cell.progress.status];
  if (!word) return <Dash />;
  return <span className={`inline-block rounded px-1.5 py-0.5 font-semibold ${STATUS_CELL[cell.progress.status]}`}>{word}</span>;
}

/** What boosts brought, which no other column counts, then the posts. */
function BoostInfo({ platform, boosts, totals }) {
  const lines = [["Boosted views", totals?.views], ["Boosted likes", totals?.likes]].filter(([, v]) => v);
  if (!lines.length && !boosts.length) return platform === "instagram" ? <span className="text-slate-600">None found</span> : <Dash />;
  return (
    <div className="space-y-3">
      {lines.length > 0 && (
        <dl className="space-y-2">
          {lines.map(([title, v]) => (
            <div key={title}>
              <dt className="font-semibold text-slate-900">{title}</dt>
              <dd className="tabular-nums">Weekly: {show(v.weekly) ?? "Not available"}</dd>
              <dd className="tabular-nums">Monthly: {show(v.monthly) ?? "Not available"}</dd>
            </div>
          ))}
        </dl>
      )}
      {boosts.length > 0 && <BoostList boosts={boosts} />}
    </div>
  );
}

function BoostList({ boosts }) {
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

function MetricName({ row }) {
  return row.part ? <span className="block pl-3 font-medium text-slate-700">{metricLabel(row)}</span> : metricLabel(row);
}

/** The week's posts, opened on demand, with the average per post. */
function PostList({ list }) {
  const columns = POST_COLUMNS[list.platform] || [];
  const noun = list.platform === "youtube" ? "video" : "post";
  const cell = "border-t border-slate-200 px-2 py-1.5";
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 font-semibold text-slate-900 hover:bg-slate-50">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        {list.platform === "youtube" ? "Videos" : "Posts"} this week ({list.items.length})
      </summary>
      {list.items.length ? (
        <div className="px-3 pb-3">
          <table className="w-full table-fixed border-collapse text-left">
            <thead className="text-slate-700">
              <tr>
                <th scope="col" className="w-[9%] px-2 py-1.5 font-semibold">Date</th>
                <th scope="col" className="w-[10%] px-2 py-1.5 font-semibold">Type</th>
                <th scope="col" className="px-2 py-1.5 font-semibold">{noun === "video" ? "Video" : "Post"}</th>
                {columns.map(([key, title]) => (
                  <th key={key} scope="col" className="w-[9%] px-2 py-1.5 text-right font-semibold">{title}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.items.map((p) => (
                <tr key={p.id}>
                  <td className={cell}>{postDate(p.publishedAt)}</td>
                  <td className={cell}>{FORMAT_LABELS[p.format] || p.format}</td>
                  <td className={cell}>
                    {p.permalink ? (
                      <a href={p.permalink} target="_blank" rel="noopener noreferrer" className="text-indigo-700 underline underline-offset-2 hover:text-indigo-900">
                        {p.title || `View ${noun}`}
                      </a>
                    ) : p.title}
                    {p.boosted && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-semibold text-amber-900">Boosted</span>}
                  </td>
                  {columns.map(([key]) => (
                    <td key={key} className={`${cell} text-right tabular-nums`}>{p[key] == null ? <Dash /> : show(p[key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 font-bold text-slate-900">
                <th scope="row" colSpan={3} className={`${cell} border-slate-300`}>
                  Average per {noun}
                  <span className="block text-xs font-medium text-slate-700">
                    {list.average.posts} {noun}{list.average.posts === 1 ? "" : "s"}
                    {list.items.some((p) => p.boosted) ? ", boosted left out" : ""}
                  </span>
                </th>
                {columns.map(([key]) => (
                  <td key={key} className={`${cell} border-slate-300 text-right tabular-nums`}>
                    {list.average.values[key] == null ? <Dash /> : show(list.average.values[key])}
                  </td>
                ))}
              </tr>
            </tfoot>
          </table>
          <p className="mt-2 text-xs text-slate-600">Numbers so far, since each {noun} went live.</p>
        </div>
      ) : (
        <p className="px-3 pb-3 text-slate-600">No {noun}s were published this week.</p>
      )}
    </details>
  );
}

/** One brand on one platform: its name spans the metric rows, as in the sheet. */
function Block({ rows, boosts, totals, posts }) {
  const text = `${LINE} px-2 py-2.5 xl:px-3`;
  const number = `${LINE} px-1 py-2.5 text-center tabular-nums`;
  return (
    <tbody className="border-b-2 border-slate-800 last:border-b-0">
      {rows.map((row, i) => (
        <tr key={row.id} className={row.part ? "bg-slate-50/60" : ""}>
          {i === 0 && (
            <th scope="rowgroup" rowSpan={rows.length} className={`${text} border-r-2 border-r-slate-800 text-left ${PLATFORM_CELL[row.platform] || "bg-slate-50"}`}>
              <BlockTitle row={row} />
            </th>
          )}
          <th scope="row" className={`${text} text-left font-semibold text-slate-900`}><MetricName row={row} /></th>
          <td className={`${number} bg-[#FFFBEA]`}>{targetText(row.targets.weekly)}</td>
          <td className={`${number} font-bold 2xl:text-base ${statusClass(row.weekly)}`}><Achieved cell={row.weekly} /></td>
          <td className={`${number} font-semibold`}><Difference cell={row.weekly} /></td>
          <td className={`${number} text-xs`}><Verdict cell={row.weekly} /></td>
          <td className={`${number} border-l-2 border-l-slate-800 bg-[#FFFBEA]`}>{targetText(row.targets.monthly)}</td>
          <td className={`${number} font-bold 2xl:text-base ${statusClass(row.monthly)}`}><Achieved cell={row.monthly} /></td>
          <td className={`${number} font-semibold`}><Difference cell={row.monthly} /></td>
          <td className={`${number} text-xs`}><Verdict cell={row.monthly} /></td>
          <td className={`${text} border-l-2 border-l-slate-800`}>{orDash(row.targets.quarter)}</td>
          <td className={text}>{orDash(row.targets.yearEnd)}</td>
          <td className={`${text} whitespace-pre-line`}>{orDash(row.unfollowers)}</td>
          {i === 0 && (
            <td rowSpan={rows.length} className={`${text} align-top`}>
              <BoostInfo platform={row.platform} boosts={boosts} totals={totals} />
            </td>
          )}
        </tr>
      ))}
      {posts && (
        <tr>
          <td colSpan={COLUMN_WIDTHS.length} className={`${LINE} p-0`}><PostList list={posts} /></td>
        </tr>
      )}
    </tbody>
  );
}

/** The same block below 1280 px, where fourteen columns can't fit. */
function BlockCard({ rows, boosts, totals, posts, report }) {
  const facts = (row) =>
    [
      ["3-Month Target", row.targets.quarter],
      ["Year-End Target", row.targets.yearEnd],
      ["Unfollowers", row.unfollowers],
    ].filter(([, value]) => value);
  return (
    <section className="overflow-hidden rounded-xl border-2 border-slate-800 bg-white text-sm text-slate-800">
      <h2 className={`border-b-2 border-slate-800 px-4 py-3 ${PLATFORM_CELL[rows[0].platform] || "bg-slate-50"}`}><BlockTitle row={rows[0]} /></h2>
      {rows.map((row) => (
        <div key={row.id} className="border-b border-slate-300 last:border-b-0">
          <h3 className={`px-4 pt-3 font-bold text-slate-900 ${row.part ? "pl-7" : ""}`}>{metricLabel(row)}</h3>
          <dl className="mt-2 grid grid-cols-2 gap-px border-y border-slate-300 bg-slate-300">
            {[["Weekly", row.weekly, row.targets.weekly, report.week], ["Monthly", row.monthly, row.targets.monthly, report.month]].map(([title, cell, target, period]) => (
              <div key={title} className={`px-4 py-2 ${statusClass(cell)} ${cell.progress.status in STATUS_CELL ? "" : "bg-white"}`}>
                <dt className="text-xs text-slate-700">{title}, {period.label}</dt>
                <dd className="text-base font-bold tabular-nums"><Achieved cell={cell} /></dd>
                {target && (
                  <dd className="text-xs text-slate-700">
                    Target {target}
                    {cell.difference != null && <> · <Difference cell={cell} /></>}
                    {STATUS_WORD[cell.progress.status] && <> · {STATUS_WORD[cell.progress.status]}</>}
                  </dd>
                )}
              </div>
            ))}
          </dl>
          {facts(row).length > 0 && (
            <dl className="space-y-1 px-4 py-3">
              {facts(row).map(([title, value]) => (
                <div key={title} className="flex justify-between gap-4">
                  <dt className="shrink-0 text-slate-600">{title}</dt>
                  <dd className="whitespace-pre-line text-right">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      ))}
      {(rows[0].platform === "instagram" || totals) && (
        <div className="border-t border-slate-300 px-4 py-3">
          <h3 className="pb-1 font-bold text-slate-900">Boosted post (which and when)</h3>
          <BoostInfo platform={rows[0].platform} boosts={boosts} totals={totals} />
        </div>
      )}
      {posts && (
        <div className="overflow-x-auto border-t border-slate-300 text-xs">
          <PostList list={posts} />
        </div>
      )}
    </section>
  );
}

/** The target matrix: targets, achieved and difference side by side. */
function ReportTable({ report }) {
  const byKey = new Map();
  for (const row of report.rows) {
    const key = `${row.brandKey}:${row.platform}`;
    byKey.set(key, [...(byKey.get(key) || []), row]);
  }
  const blocks = [...byKey].map(([key, rows]) => ({
    key,
    rows,
    // The boosted posts are Instagram's; YouTube only reports promoted views.
    boosts: rows[0].platform === "instagram" ? report.boosts.filter((b) => b.brandKey === rows[0].brandKey) : [],
    totals: report.boosted?.find((b) => b.brandKey === rows[0].brandKey && b.platform === rows[0].platform),
    posts: (report.posts || []).find((p) => p.brandKey === rows[0].brandKey && p.platform === rows[0].platform) || null,
  }));
  // Caveats stay out of the table; the same one often covers several metrics.
  const notes = blocks.flatMap(({ key, rows }) =>
    [...new Set(rows.flatMap((r) => r.notes || []))].map((text) => ({
      key: `${key}:${text}`,
      where: `${rows[0].brandLabel} ${PLATFORM_LABELS[rows[0].platform]}`,
      metrics: rows.filter((r) => r.notes?.includes(text)).map(metricLabel).join(", "),
      text,
    }))
  );
  const warnings = report.warnings || [];
  const head = "border border-slate-400 px-1.5 py-2 text-center align-middle text-xs font-bold 2xl:px-2 2xl:text-sm";

  return (
    <>
      <div className="hidden overflow-hidden rounded-xl border-2 border-slate-800 bg-white xl:block">
        <table className="-m-px w-[calc(100%+2px)] table-fixed border-collapse text-[0.8125rem] text-slate-800 [overflow-wrap:break-word]">
          <colgroup>
            {COLUMN_WIDTHS.map((w, i) => <col key={i} style={{ width: w }} />)}
          </colgroup>
          <thead className="border-b-2 border-slate-800 bg-[#FFF2CC] text-slate-900">
            <tr>
              <th scope="col" rowSpan={2} className={head}>Brand</th>
              <th scope="col" rowSpan={2} className={head}>Metric</th>
              <th scope="colgroup" colSpan={4} className={`${head} bg-[#FFE45C]`}>
                Weekly<span className="block text-xs font-medium text-slate-700">{report.week.label}</span>
              </th>
              <th scope="colgroup" colSpan={4} className={`${head} border-l-2 border-l-slate-800 bg-[#FFE45C]`}>
                Monthly<span className="block text-xs font-medium text-slate-700">{report.month.label}</span>
              </th>
              <th scope="col" rowSpan={2} className={`${head} border-l-2 border-l-slate-800`}>3-Month Target</th>
              <th scope="col" rowSpan={2} className={head}>Year-End Target</th>
              <th scope="col" rowSpan={2} className={head}>Unfollowers</th>
              <th scope="col" rowSpan={2} className={head}>Boosted post (which and when)</th>
            </tr>
            <tr>
              {["Target", "Achieved", "Difference", "Target vs Actual", "Target", "Achieved", "Difference", "Target vs Actual"].map((title, i) => (
                <th key={i} scope="col" className={`${head} ${i === 4 ? "border-l-2 border-l-slate-800" : ""}`}>{title}</th>
              ))}
            </tr>
          </thead>
          {blocks.map(({ key, ...block }) => <Block key={key} {...block} />)}
        </table>
      </div>
      <div className="space-y-5 xl:hidden">
        {blocks.map(({ key, ...block }) => <BlockCard key={key} {...block} report={report} />)}
      </div>
      {notes.length + warnings.length > 0 && (
        <details className="text-sm text-slate-700">
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-slate-900">
            Data notes ({notes.length + warnings.length})
          </summary>
          <ul className="mt-1 space-y-1">
            {warnings.map((w) => (
              <li key={`${w.brandKey}:${w.message}`}><span className="font-semibold text-slate-900">{w.brandLabel}:</span> {w.message}</li>
            ))}
            {notes.map((n) => (
              <li key={n.key}><span className="font-semibold text-slate-900">{n.where}</span> ({n.metrics}): {n.text}</li>
            ))}
          </ul>
        </details>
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
              {!report.week.complete && "This week isn't over yet. "}
              Boosted views and likes aren&apos;t counted; they are in the Boosted post column. Monthly covers 28 days.
            </p>
            <ul className="flex flex-wrap gap-2 text-xs font-semibold" aria-label="Colour key">
              {STATUS_KEY.map((k) => (
                <li key={k.status} className={`rounded-md border border-current px-2.5 py-1 ${STATUS_CELL[k.status]}`}>{k.label}</li>
              ))}
            </ul>
          </div>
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
