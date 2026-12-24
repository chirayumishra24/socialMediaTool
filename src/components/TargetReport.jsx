"use client";

import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Loader2, RefreshCw, SlidersHorizontal } from "lucide-react";
import PodcastReport from "@/components/PodcastReport";
import { PODCASTS_KEY } from "@/lib/report-access";
import { formatTarget, layoutBlock, parseSavedFilters } from "@/lib/target-report-view";
import { getPresetWeek, shiftWeekBounds } from "@/lib/week-filter";

const PLATFORM_LABELS = { instagram: "Instagram", youtube: "YouTube" };
// Green, amber and red are kept for results; nothing else in the table uses them.
const STATUS_CELL = {
  achieved: "bg-emerald-100 text-emerald-900",
  "on-track": "bg-amber-100 text-amber-900",
  behind: "bg-rose-100 text-rose-900",
};
const STATUS_TEXT = { achieved: "text-emerald-700", "on-track": "text-amber-700", behind: "text-rose-700" };
const STATUS_WORD = { achieved: "Met", "on-track": "Close", behind: "Below" };

const STATUS_KEY = [
  { status: "achieved", label: "Target met" },
  { status: "on-track", label: "Close to target" },
  { status: "behind", label: "Below target" },
];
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
const COLUMN_WIDTHS = ["7.5%", "9%", "5.25%", "6.75%", "7.25%", "5%", "5.25%", "6.75%", "7.25%", "5%", "7%", "9.5%", "7.5%", "11%"];
// Cells draw their own right and bottom lines: shared (collapsed) borders would
// scroll away from under the fixed heading rows.
const LINE = "border-b border-slate-300";
const THIN = "border-r";
const THICK = "border-r-2 border-r-slate-700";

const Dash = () => <span className="text-slate-400" aria-hidden="true">–</span>;

/** The number achieved; why one is missing stays in the data notes. */
function Achieved({ cell }) {
  return cell.value == null ? <span className="text-xs font-normal text-slate-600">Not available</span> : <span className="whitespace-nowrap">{show(cell.value)}</span>;
}

function Difference({ cell }) {
  if (cell.difference == null) return null;
  return <span className={`whitespace-nowrap ${STATUS_TEXT[cell.progress.status] || ""}`}>{signed(cell.difference)}</span>;
}

/** What boosts brought, which no other column counts, then the posts. */
function BoostInfo({ platform, boosts, totals }) {
  const lines = [["Boosted views", totals?.views], ["Boosted likes", totals?.likes]].filter(([, v]) => v);
  if (!lines.length && !boosts.length) return platform === "instagram" ? <span className="text-slate-600">None found</span> : null;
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
      <span className="block text-sm font-semibold text-slate-700">{PLATFORM_LABELS[row.platform]}</span>
    </>
  );
}

/** "1 of 3 met" for each period that has targets to check. */
function MetCounts({ met, className }) {
  const periods = [["Weekly", met.weekly], ["Monthly", met.monthly]].filter(([, m]) => m);
  if (!periods.length) return null;
  return (
    <dl className={`text-xs font-normal text-slate-700 ${className}`}>
      {periods.map(([title, m]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd className="font-bold text-slate-900">{m.met} of {m.of} met</dd>
        </div>
      ))}
    </dl>
  );
}

const contentLabel = (platform) => (platform === "youtube" ? "Videos posted" : "Posts published");

/** Said once for a block instead of "Not available" in every cell. */
function NoNumbers({ reason }) {
  return (
    <>
      <span className="block font-semibold text-slate-800">No numbers for these dates</span>
      {reason && <span className="block text-xs text-slate-600">{reason}</span>}
    </>
  );
}

function PostTitle({ post, noun }) {
  return (
    <>
      {post.permalink ? (
        <a href={post.permalink} target="_blank" rel="noopener noreferrer" className="text-indigo-700 underline underline-offset-2 hover:text-indigo-900">
          {post.title || `View ${noun}`}
        </a>
      ) : post.title}
      {post.boosted && <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs font-semibold text-slate-800">Boosted</span>}
    </>
  );
}

/** The posts as a list, where a table of eight columns can't fit. */
function StackedPosts({ list, columns, noun }) {
  const numbers = (values) => (
    <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
      {columns.map(([key, title]) => (
        <div key={key} className="flex gap-1">
          <dt className="text-slate-600">{title}</dt>
          <dd className="font-semibold tabular-nums text-slate-900">{values[key] == null ? <Dash /> : show(values[key])}</dd>
        </div>
      ))}
    </dl>
  );
  return (
    <div className="px-3 pb-3">
      <ul>
        {list.items.map((p) => (
          <li key={p.id} className="border-t border-slate-200 py-2">
            <PostTitle post={p} noun={noun} />
            <span className="block text-slate-600">{postDate(p.publishedAt)}, {FORMAT_LABELS[p.format] || p.format}</span>
            {numbers(p)}
          </li>
        ))}
      </ul>
      <div className="rounded-md bg-slate-100 p-2">
        <p className="font-bold text-slate-900">
          Average per {noun}{list.items.some((p) => p.boosted) ? ", boosted left out" : ""}
        </p>
        {numbers(list.average.values)}
      </div>
      <p className="mt-2 text-slate-600">Numbers so far, since each {noun} went live.</p>
    </div>
  );
}

/** The week's posts, opened on demand, with the average per post. */
function PostList({ list, stacked = false }) {
  const columns = POST_COLUMNS[list.platform] || [];
  const noun = list.platform === "youtube" ? "video" : "post";
  const cell = "border-t border-slate-200 px-2 py-1.5";
  return (
    <details className="group">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 font-semibold text-slate-900 hover:bg-slate-50">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        {list.platform === "youtube" ? "Videos" : "Posts"} this week ({list.items.length})
      </summary>
      {!list.items.length ? (
        <p className="px-3 pb-3 text-slate-600">No {noun}s were published this week.</p>
      ) : stacked ? (
        <StackedPosts list={list} columns={columns} noun={noun} />
      ) : (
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
                  <td className={cell}><PostTitle post={p} noun={noun} /></td>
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
      )}
    </details>
  );
}

/** Target, Achieved, Difference and Target vs Actual for one period. */
function PeriodCells({ cell, target, slim, missing, rowSpan, first }) {
  const base = `${LINE} px-1.5 text-right tabular-nums ${slim ? "py-1.5" : "py-2.5"}`;
  const status = cell.progress.status;
  return (
    <>
      <td className={`${base} ${THIN}`}>{formatTarget(target)}</td>
      {missing && first && (
        <td colSpan={3} rowSpan={rowSpan} className={`${LINE} ${THICK} bg-slate-50 px-3 py-2 text-center align-middle`}>
          <NoNumbers reason={cell.notes?.[0]} />
        </td>
      )}
      {!missing && (
        <>
          <td className={`${base} ${THIN} text-slate-900 ${slim ? "font-semibold" : "font-bold 2xl:text-base"}`}><Achieved cell={cell} /></td>
          <td className={`${base} ${THIN} font-semibold`}><Difference cell={cell} /></td>
          <td className={`${LINE} ${THICK} px-1 text-center text-xs font-bold ${STATUS_CELL[status] || ""}`}>{STATUS_WORD[status]}</td>
        </>
      )}
    </>
  );
}

/** One brand on one platform: its name spans the metric rows, as in the sheet. */
function Block({ view, boosts, totals, posts, first }) {
  const { rows, content, missing, met, noNumbers } = view;
  const text = `${LINE} px-2 2xl:px-3`;
  const height = rows.length + (content ? 1 : 0);
  // A metric's longer-term cells run down beside its parts, which have none.
  const span = (i) => {
    const next = rows.findIndex((r, j) => j > i && !r.part);
    return (next === -1 ? rows.length : next) - i;
  };
  const longCell = (i) => (span(i) > 1 ? "align-top" : "align-middle");
  return (
    <tbody className={`[&>tr:last-child>*]:border-b-0 ${first ? "" : "[&>tr:first-child>*]:border-t-2 [&>tr:first-child>*]:border-t-slate-700"}`}>
      {rows.map((row, i) => (
        <tr key={row.id}>
          {i === 0 && (
            <th scope="rowgroup" rowSpan={height} className={`${text} ${THICK} bg-slate-50 py-2.5 text-left align-top`}>
              {/* Stays in view beside its rows, just under the fixed headings. */}
              <div className="sticky top-32">
                <BlockTitle row={row} />
                <MetCounts met={met} className="mt-3 space-y-1" />
              </div>
            </th>
          )}
          <th scope="row" className={`${LINE} ${THIN} pr-2 text-left ${row.part ? "py-1.5 pl-5 font-medium text-slate-700 2xl:pl-7" : "py-2.5 pl-2 font-semibold text-slate-900 2xl:pl-3"}`}>{metricLabel(row)}</th>
          {["weekly", "monthly"].map((period) => (
            <PeriodCells key={period} cell={row[period]} target={row.targets[period]} slim={row.part} missing={missing[period]} rowSpan={rows.length} first={i === 0} />
          ))}
          {(i === 0 || !row.part) && (
            <>
              <td rowSpan={span(i)} className={`${text} ${THIN} py-2.5 ${longCell(i)}`}>{formatTarget(row.targets.quarter)}</td>
              <td rowSpan={span(i)} className={`${text} ${THIN} py-2.5 ${longCell(i)}`}>{formatTarget(row.targets.yearEnd)}</td>
              <td rowSpan={span(i)} className={`${text} ${THIN} whitespace-pre-line py-2.5 ${longCell(i)}`}>{!noNumbers && row.unfollowers}</td>
            </>
          )}
          {i === 0 && (
            <td rowSpan={height} className={`${text} py-2.5 align-top`}>
              {!(noNumbers && !totals && !boosts.length) && <BoostInfo platform={row.platform} boosts={boosts} totals={totals} />}
            </td>
          )}
        </tr>
      ))}
      {content && (
        <tr className="text-slate-900">
          <th scope="row" className={`${text} ${THIN} py-2.5 text-left font-semibold`}>{contentLabel(rows[0].platform)}</th>
          <td colSpan={4} className={`${text} ${THICK} py-2.5`}>{content.weekly}</td>
          <td colSpan={4} className={`${text} ${THICK} py-2.5`}>{content.monthly}</td>
          <td colSpan={3} className={`${LINE} ${THIN}`} />
        </tr>
      )}
      {posts && (
        <tr>
          <td colSpan={COLUMN_WIDTHS.length} className={LINE}><PostList list={posts} /></td>
        </tr>
      )}
    </tbody>
  );
}

const COMPACT_NUMBER = "border-l border-t border-slate-300 px-2 py-2 text-right align-top tabular-nums";

/** One period of one metric in the small table. */
function CompactCell({ cell, target, noNumbers }) {
  const status = cell.progress.status;
  return (
    <td className={COMPACT_NUMBER}>
      {!noNumbers && <span className="block font-bold text-slate-900"><Achieved cell={cell} /></span>}
      {target && <span className="block text-xs text-slate-600">Target {formatTarget(target)}</span>}
      {STATUS_WORD[status] && (
        <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-xs font-bold ${STATUS_CELL[status]}`}>
          {STATUS_WORD[status]} {signed(cell.difference)}
        </span>
      )}
    </td>
  );
}

/** The same block below 1280 px: a small Metric, Weekly and Monthly table. */
function CompactBlock({ view, boosts, totals, posts, report }) {
  const { rows, content, met, noNumbers } = view;
  const label = "border-t border-slate-300 px-3 py-2 text-left align-top font-semibold text-slate-900";
  const longTerm = rows.filter((r) => r.targets.quarter || r.targets.yearEnd);
  const followers = noNumbers ? null : rows.find((r) => r.unfollowers);
  return (
    <section className="overflow-hidden rounded-xl border border-slate-500 bg-white text-sm text-slate-800">
      <div className="flex items-start justify-between gap-4 bg-slate-50 p-3">
        <h2><BlockTitle row={rows[0]} /></h2>
        <MetCounts met={met} className="flex gap-4 text-right" />
      </div>
      <table className="w-full table-fixed border-separate border-spacing-0 [overflow-wrap:break-word]">
        <thead className="bg-[#E4EBF3] text-xs text-slate-900">
          <tr>
            <th scope="col" className={`${label} w-[32%]`}>Metric</th>
            {[["Weekly", report.week.label], ["Monthly", report.month.label]].map(([title, dates]) => (
              <th key={title} scope="col" className={COMPACT_NUMBER}>
                {title}<span className="block font-medium text-slate-700">{dates}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {noNumbers && (
            <tr><td colSpan={3} className={label}><NoNumbers reason={rows[0].weekly.notes?.[0]} /></td></tr>
          )}
          {rows.filter((r) => !noNumbers || r.targets.weekly || r.targets.monthly).map((row) => (
            <tr key={row.id}>
              <th scope="row" className={label}>{row.part ? <span className="block pl-3 font-medium text-slate-700">{metricLabel(row)}</span> : metricLabel(row)}</th>
              <CompactCell cell={row.weekly} target={row.targets.weekly} noNumbers={noNumbers} />
              <CompactCell cell={row.monthly} target={row.targets.monthly} noNumbers={noNumbers} />
            </tr>
          ))}
          {followers && (
            <tr>
              <th scope="row" className={label}>Unfollowers</th>
              {[followers.unfollowersWeek, followers.unfollowersMonth].map((value, i) => (
                <td key={i} className={`${COMPACT_NUMBER} font-bold text-slate-900`}><Achieved cell={{ value }} /></td>
              ))}
            </tr>
          )}
          {content && (
            <tr>
              <th scope="row" className={label}>{contentLabel(rows[0].platform)}</th>
              <td className={`${COMPACT_NUMBER} text-xs`}>{content.weekly}</td>
              <td className={`${COMPACT_NUMBER} text-xs`}>{content.monthly}</td>
            </tr>
          )}
        </tbody>
      </table>
      {longTerm.length > 0 && (
        <details className="group border-t border-slate-300">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 font-semibold text-slate-900">
            <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
            3-month and year-end targets
          </summary>
          <dl className="space-y-2 px-3 pb-3">
            {longTerm.map((row) => (
              <div key={row.id}>
                <dt className="font-semibold text-slate-900">{metricLabel(row)}</dt>
                {row.targets.quarter && <dd>3-month: {formatTarget(row.targets.quarter)}</dd>}
                {row.targets.yearEnd && <dd>Year-end: {formatTarget(row.targets.yearEnd)}</dd>}
              </div>
            ))}
          </dl>
        </details>
      )}
      {(totals || boosts.length > 0) && (
        <div className="border-t border-slate-300 p-3">
          <h3 className="pb-1 font-bold text-slate-900">Boosted post (which and when)</h3>
          <BoostInfo platform={rows[0].platform} boosts={boosts} totals={totals} />
        </div>
      )}
      {posts && <div className="border-t border-slate-300"><PostList list={posts} stacked /></div>}
    </section>
  );
}

/** The target matrix: targets, achieved and difference side by side. */
function ReportTable({ report, belowOnly }) {
  const byKey = new Map();
  for (const row of report.rows) {
    const key = `${row.brandKey}:${row.platform}`;
    byKey.set(key, [...(byKey.get(key) || []), row]);
  }
  const blocks = [...byKey].map(([key, rows]) => ({
    key,
    rows,
    view: layoutBlock(rows, { belowOnly }),
    // The boosted posts are Instagram's; YouTube only reports promoted views.
    boosts: rows[0].platform === "instagram" ? report.boosts.filter((b) => b.brandKey === rows[0].brandKey) : [],
    totals: report.boosted?.find((b) => b.brandKey === rows[0].brandKey && b.platform === rows[0].platform),
    posts: (!belowOnly && report.posts?.find((p) => p.brandKey === rows[0].brandKey && p.platform === rows[0].platform)) || null,
  }));
  const shown = blocks.filter((b) => b.view.rows.length);
  // Left out by the filter, yet not known to be fine: say which ones.
  const unchecked = belowOnly ? blocks.filter((b) => b.view.noNumbers) : [];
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
  const head = "border-b border-slate-400 py-2 align-middle text-xs font-bold 2xl:text-sm";
  const top = `${head} border-b-2 border-b-slate-700 px-2 text-left 2xl:px-3`;

  return (
    <>
      {shown.length > 0 && (
        // `clip`, not `hidden`: hidden would stop the headings from sticking.
        <div className="hidden overflow-clip rounded-xl border border-slate-500 bg-white xl:block">
          <table className="w-full table-fixed border-separate border-spacing-0 text-[0.8125rem] text-slate-800 [overflow-wrap:break-word]">
            <colgroup>
              {COLUMN_WIDTHS.map((w, i) => <col key={i} style={{ width: w }} />)}
            </colgroup>
            <thead className="sticky top-0 z-10 bg-[#E4EBF3] text-slate-900">
              <tr>
                <th scope="col" rowSpan={2} className={`${top} ${THICK}`}>Brand</th>
                <th scope="col" rowSpan={2} className={`${top} ${THIN}`}>Metric</th>
                {[["Weekly", report.week.label], ["Monthly", report.month.label]].map(([title, dates]) => (
                  <th key={title} scope="colgroup" colSpan={4} className={`${head} ${THICK} bg-[#D3DEEA] px-1.5 text-center`}>
                    <span className="text-sm">{title}</span>
                    <span className="block text-xs font-medium text-slate-700">{dates}</span>
                  </th>
                ))}
                <th scope="col" rowSpan={2} className={`${top} ${THIN}`}>3-Month Target</th>
                <th scope="col" rowSpan={2} className={`${top} ${THIN}`}>Year-End Target</th>
                <th scope="col" rowSpan={2} className={`${top} ${THIN}`}>Unfollowers</th>
                <th scope="col" rowSpan={2} className={top}>Boosted post (which and when)</th>
              </tr>
              <tr>
                {["weekly", "monthly"].flatMap((period) =>
                  ["Target", "Achieved", "Difference", "Target vs Actual"].map((title, i) => (
                    <th key={`${period} ${title}`} scope="col" className={`${head} border-b-2 border-b-slate-700 px-1.5 ${i === 3 ? `${THICK} text-center` : `${THIN} text-right`}`}>{title}</th>
                  ))
                )}
              </tr>
            </thead>
            {shown.map(({ key, ...block }, i) => <Block key={key} {...block} first={i === 0} />)}
          </table>
        </div>
      )}
      <div className="grid items-start gap-5 md:grid-cols-2 xl:hidden">
        {shown.map(({ key, ...block }) => <CompactBlock key={key} {...block} report={report} />)}
      </div>
      {!shown.length && <p className="text-sm text-slate-700">Nothing is below target here.</p>}
      {unchecked.length > 0 && (
        <p className="text-sm text-slate-700">
          No numbers to check for {unchecked.map((b) => `${b.rows[0].brandLabel} ${PLATFORM_LABELS[b.rows[0].platform]}`).join(", ")}.
        </p>
      )}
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

/** A named group of tick boxes: ticked means shown. */
function FilterGroup({ legend, options, hidden, onToggle }) {
  return (
    <div role="group" aria-label={legend} className="flex flex-wrap items-center gap-2">
      <span className="text-sm font-semibold text-slate-700 max-sm:w-full" aria-hidden="true">{legend}</span>
      {options.map((o) => (
        <label key={o.id} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50">
          <input type="checkbox" checked={!hidden.includes(o.id)} onChange={() => onToggle(o.id)} className="size-4 accent-indigo-600" />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function Switch({ label, checked, onChange }) {
  return (
    <label className="relative inline-flex min-h-11 cursor-pointer items-center gap-2 text-sm font-medium text-slate-900">
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className="relative h-6 w-10 shrink-0 rounded-full bg-slate-500 transition-colors after:absolute after:left-0.5 after:top-0.5 after:size-5 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-indigo-600 peer-checked:after:translate-x-4 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-600"
      />
      {label}
    </label>
  );
}

// Kept per address: a choice made on one shared link must not affect another.
const filtersKey = (endpoint) => `report_filters:${endpoint}`;

function readFilters(endpoint) {
  try {
    return parseSavedFilters(window.localStorage.getItem(filtersKey(endpoint)));
  } catch {
    return parseSavedFilters(null); // on the server, or storage is blocked
  }
}

/**
 * The weekly target report: week picker, filters and tables. Used by /report
 * (signed in) and by shared links, which pass `maxWeeksBack` and no refresh.
 * @param {string} endpoint      GET url returning the report; `?week=` is added
 * @param {number} [maxWeeksBack] complete weeks a visitor may look back over
 * @param {boolean} [canEditPodcasts] may set the school of a podcast episode
 * @param {(report: object|null) => React.ReactNode} [renderActions]
 */
export default function TargetReport({ endpoint, canRefresh = false, canEditPodcasts = false, maxWeeksBack = null, renderActions }) {
  const [request, setRequest] = useState({ n: 0, week: null, refresh: false });
  const [result, setResult] = useState({ n: -1, report: null, error: "" });
  // Nothing that depends on these is drawn before a report has loaded.
  const [filters, setFilters] = useState(() => readFilters(endpoint));
  const [filtersOpen, setFiltersOpen] = useState(false);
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
  const { hidden, belowOnly } = filters;
  const changeFilters = (change) => {
    const next = { ...filters, ...change };
    setFilters(next);
    try {
      window.localStorage.setItem(filtersKey(endpoint), JSON.stringify(next));
    } catch { /* storage is blocked: the choice lasts until the page closes */ }
  };
  const toggle = (id) => changeFilters({ hidden: hidden.includes(id) ? hidden.filter((x) => x !== id) : [...hidden, id] });

  const start = request.week || bounds.last;
  const newest = maxWeeksBack ? bounds.last : bounds.current;
  const oldest = maxWeeksBack ? shiftWeekBounds(bounds.last, -(maxWeeksBack - 1)).startDate : null;
  const step = (delta) => load({ week: shiftWeekBounds(start, delta).startDate });

  const platforms = Object.keys(PLATFORM_LABELS).filter((p) => report?.rows.some((r) => r.platform === p));
  const groups = [
    {
      legend: "Branch",
      options: [
        ...(report?.brands || []).map((b) => ({ id: b.brandKey, label: b.label })),
        ...(report?.podcasts ? [{ id: PODCASTS_KEY, label: "Podcasts" }] : []),
      ],
    },
    { legend: "Platform", options: platforms.map((p) => ({ id: p, label: PLATFORM_LABELS[p] })) },
  ].filter((g) => g.options.length > 1);
  // Only what has a tick box can be hidden, so a saved choice can't get stuck.
  const off = groups.flatMap((g) => g.options.map((o) => o.id)).filter((id) => hidden.includes(id));
  const rows = (report?.rows || []).filter((r) => !off.includes(r.brandKey) && !off.includes(r.platform));
  const filtersOn = off.length + (belowOnly ? 1 : 0);
  // Someone given only the podcasts has no target tables at all.
  const hasTables = Boolean(report?.rows.length);
  const podcasts = off.includes(PODCASTS_KEY) ? null : report?.podcasts;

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

      {hasTables && (
        <div>
          <button
            type="button"
            aria-expanded={filtersOpen}
            aria-controls="report-filters"
            onClick={() => setFiltersOpen(!filtersOpen)}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 sm:hidden"
          >
            <SlidersHorizontal className="size-4" /> Filters{filtersOn > 0 && ` (${filtersOn} on)`}
          </button>
          <div id="report-filters" className={`flex-wrap items-center gap-x-8 gap-y-3 max-sm:mt-3 sm:flex ${filtersOpen ? "flex" : "hidden"}`}>
            {groups.map((g) => <FilterGroup key={g.legend} {...g} hidden={hidden} onToggle={toggle} />)}
            <Switch label="Only below target" checked={belowOnly} onChange={(on) => changeFilters({ belowOnly: on })} />
          </div>
        </div>
      )}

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
              {hasTables && "Boosted views and likes aren't counted; they are in the Boosted post column. "}
              Monthly is the last full calendar month.
            </p>
            {hasTables && (
              <ul className="flex flex-wrap gap-2 text-xs font-semibold" aria-label="Colour key">
                {STATUS_KEY.map((k) => (
                  <li key={k.status} className={`rounded-md px-2.5 py-1 ${STATUS_CELL[k.status]}`}>{k.label}</li>
                ))}
              </ul>
            )}
          </div>
          {rows.length > 0 && <ReportTable report={{ ...report, rows }} belowOnly={belowOnly} />}
          {!rows.length && !podcasts && (
            <p className="text-sm text-slate-600">Tick at least one branch and one platform to see numbers.</p>
          )}
          {podcasts && (
            <PodcastReport podcasts={podcasts} week={report.week} month={report.month} canEdit={canEditPodcasts} onSaved={() => load({})} />
          )}
          <p className="text-sm text-slate-600">Data loaded {new Date(report.fetchedAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}.</p>
        </div>
      )}
    </div>
  );
}
