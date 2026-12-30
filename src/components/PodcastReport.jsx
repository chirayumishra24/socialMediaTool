"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { COMPACT_NUMBER, CompactCell, LINE, MetCounts, PeriodCells, THICK, THIN } from "@/components/ReportCells";
import { show } from "@/components/report-status";
import { podcastBlock } from "@/lib/target-report-view";

const PERIODS = [["weekly", "Weekly", "week"], ["monthly", "Monthly", "month"]];
// School and Metric, then Target, Achieved, Difference and Target vs Actual twice.
const COLUMN_WIDTHS = ["13%", "11%", ...Array(8).fill("9.5%")];
const FRAME = "overflow-hidden rounded-xl border border-slate-500 bg-white text-sm text-slate-800";

const day = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** Lets a report admin say which school an episode belongs to. */
function SchoolPicker({ item, schools, onSaved }) {
  const [state, setState] = useState({ saving: false, error: "" });
  const save = async (school) => {
    setState({ saving: true, error: "" });
    try {
      const res = await fetch("/api/targets/podcasts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ videoId: item.id, school }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || "The school couldn't be saved");
      setState({ saving: false, error: "" });
      onSaved();
    } catch (err) {
      setState({ saving: false, error: err.message });
    }
  };
  return (
    <>
      <select
        aria-label={`School for ${item.title}`}
        value={item.school || ""}
        disabled={state.saving}
        onChange={(e) => save(e.target.value)}
        className="min-h-11 rounded-lg border border-slate-300 bg-white px-2 text-sm text-slate-900 disabled:opacity-50"
      >
        {!item.school && <option value="" disabled>Choose school</option>}
        {schools.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
      </select>
      {state.error && <span role="alert" className="block text-xs text-rose-700">{state.error}</span>}
    </>
  );
}

function Episodes({ title, items, schools, canEdit, onSaved }) {
  const label = (key) => schools.find((s) => s.key === key)?.label || "School not set";
  return (
    <details className="group border-slate-300 not-first:border-t">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 font-semibold text-slate-900 hover:bg-slate-50">
        <ChevronRight className="size-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        {title} ({items.length})
      </summary>
      {!items.length ? (
        <p className="px-3 pb-3 text-slate-600">No podcasts were published in these dates.</p>
      ) : (
        <ul className="px-3 pb-3">
          {items.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-slate-200 py-2">
              <div className="min-w-0 flex-1 basis-72">
                <a href={p.permalink} target="_blank" rel="noopener noreferrer" className="text-indigo-700 underline underline-offset-2 hover:text-indigo-900">
                  {p.title}
                </a>
                <span className="block text-slate-600">
                  {day(p.publishedAt)}, {p.clip ? "Teaser" : "Episode"}{!canEdit && `, ${label(p.school)}`}
                </span>
              </div>
              <dl className="flex flex-wrap gap-x-4 tabular-nums">
                {[["Views", p.views], ["Likes", p.likes], ["Comments", p.comments]].map(([name, value]) => (
                  <div key={name} className="flex gap-1">
                    <dt className="text-slate-600">{name}</dt>
                    <dd className="font-semibold text-slate-900">{show(value)}</dd>
                  </div>
                ))}
              </dl>
              {canEdit && <div><SchoolPicker item={p} schools={schools} onSaved={onSaved} /></div>}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

function SchoolRows({ block, first }) {
  const { label, rows, missing, met } = block;
  return (
    <tbody className={`[&>tr:last-child>*]:border-b-0 ${first ? "" : "[&>tr:first-child>*]:border-t-2 [&>tr:first-child>*]:border-t-slate-700"}`}>
      {rows.map((row, i) => (
        <tr key={row.id}>
          {i === 0 && (
            <th scope="rowgroup" rowSpan={rows.length} className={`${LINE} ${THICK} bg-slate-50 px-3 py-2 text-left align-top`}>
              <span className="block text-base font-bold text-slate-900">{label}</span>
              <MetCounts met={met} className="mt-2 space-y-1" />
            </th>
          )}
          <th scope="row" className={`${LINE} ${THIN} px-3 py-1.5 text-left font-semibold text-slate-900`}>{row.metricLabel}</th>
          {PERIODS.map(([key]) => (
            <PeriodCells key={key} cell={row[key]} target={row.targets[key]} slim missing={missing[key]} rowSpan={rows.length} first={i === 0} />
          ))}
        </tr>
      ))}
    </tbody>
  );
}

/** The same school below 1024 px. */
function CompactSchool({ block, dates }) {
  const label = "border-t border-slate-300 px-3 py-2 text-left align-top font-semibold text-slate-900";
  return (
    <section className={FRAME}>
      <div className="flex items-start justify-between gap-4 bg-slate-50 p-3">
        <h3 className="text-base font-bold text-slate-900">{block.label}</h3>
        <MetCounts met={block.met} className="flex gap-4 text-right" />
      </div>
      <table className="w-full table-fixed border-separate border-spacing-0">
        <thead className="bg-[#E4EBF3] text-xs text-slate-900">
          <tr>
            <th scope="col" className={`${label} w-[32%]`}>Metric</th>
            {PERIODS.map(([key, title, window]) => (
              <th key={key} scope="col" className={COMPACT_NUMBER}>
                {title}<span className="block font-medium text-slate-700">{dates[window].label}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row) => (
            <tr key={row.id}>
              <th scope="row" className={label}>{row.metricLabel}</th>
              {PERIODS.map(([key]) => <CompactCell key={key} cell={row[key]} target={row.targets[key]} />)}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Podcasts per school against their targets, laid out like the target tables. */
export default function PodcastReport({ podcasts, week, month, belowOnly = false, canEdit = false, onSaved }) {
  if (podcasts.error) {
    return (
      <section>
        <h2 className="text-lg font-bold text-slate-900">Podcasts</h2>
        <p role="alert" className="mt-1 text-sm text-rose-800">{podcasts.error}</p>
      </section>
    );
  }
  const dates = { week, month };
  const blocks = [...podcasts.rows, { school: "total", label: "All schools", ...podcasts.total }]
    .map((r) => ({ key: r.school || "none", label: r.label, ...podcastBlock(r, { belowOnly }) }))
    .filter((b) => b.rows.length);

  if (!blocks.length) return <p className="text-sm text-slate-700">No podcast numbers are below target here.</p>;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Podcasts</h2>
        <p className="max-w-3xl text-sm text-slate-700">
          Episodes published on YouTube in these dates, with their views, likes and comments so far. Teasers are counted, but their views aren&apos;t included.
        </p>
      </div>
      <div className={`${FRAME} hidden lg:block`}>
        <table className="w-full table-fixed border-separate border-spacing-0">
          <colgroup>{COLUMN_WIDTHS.map((width, i) => <col key={i} style={{ width }} />)}</colgroup>
          <thead className="bg-[#E4EBF3] text-xs text-slate-900">
            <tr>
              <th scope="col" rowSpan={2} className={`border-b-2 border-b-slate-700 ${THICK} px-3 text-left`}>School</th>
              <th scope="col" rowSpan={2} className={`border-b-2 border-b-slate-700 ${THICK} px-3 text-left`}>Metric</th>
              {PERIODS.map(([key, title, window]) => (
                <th key={key} scope="colgroup" colSpan={4} className={`${LINE} ${THICK} bg-[#D3DEEA] py-2`}>
                  <span className="text-sm">{title}</span>
                  <span className="block font-medium text-slate-700">{dates[window].label}</span>
                </th>
              ))}
            </tr>
            <tr>
              {PERIODS.flatMap(([key]) =>
                ["Target", "Achieved", "Difference", "Target vs Actual"].map((title, i) => (
                  <th key={`${key} ${title}`} scope="col" className={`border-b-2 border-b-slate-700 px-1.5 py-2 ${i === 3 ? `${THICK} text-center` : `${THIN} text-right`}`}>{title}</th>
                ))
              )}
            </tr>
          </thead>
          {blocks.map((b, i) => <SchoolRows key={b.key} block={b} first={i === 0} />)}
        </table>
      </div>
      <div className="grid items-start gap-5 md:grid-cols-2 lg:hidden">
        {blocks.map((b) => <CompactSchool key={b.key} block={b} dates={dates} />)}
      </div>
      <div className={FRAME}>
        {PERIODS.map(([key, title, window]) => (
          <Episodes
            key={key}
            title={`${title} podcasts, ${dates[window].label}`}
            items={podcasts.items[key]}
            schools={podcasts.schools}
            canEdit={canEdit}
            onSaved={onSaved}
          />
        ))}
      </div>
      {canEdit && podcasts.unknownTargets?.length > 0 && (
        <p className="text-sm text-slate-700">
          These podcast rows in the targets sheet weren&apos;t recognised: {podcasts.unknownTargets.join("; ")}. Name them like &quot;Podcast - CCWS&quot; or
          &quot;Podcast - All&quot;, with the metric Episodes, Views, Likes or Comments.
        </p>
      )}
      {podcasts.unreadable.length > 0 && (
        <p className="text-sm text-slate-700">The YouTube videos of {podcasts.unreadable.join(" and ")} couldn&apos;t be read. Try Refresh in a few minutes.</p>
      )}
    </section>
  );
}
