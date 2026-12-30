"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { STATUS_CELL, STATUS_WORD, show, signed } from "@/components/report-status";
import { formatTarget } from "@/lib/target-report-view";

const COLUMNS = [["episodes", "Episodes"], ["views", "Views"], ["likes", "Likes"], ["comments", "Comments"], ["clips", "Teasers"]];
const PERIODS = [["weekly", "Weekly", "week"], ["monthly", "Monthly", "month"]];
const LINE = "border-b border-slate-300";
const THICK = "border-r-2 border-r-slate-700";

const day = (iso) => new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });

/** What a number is measured against, under it; nothing without a target. */
function Against({ target }) {
  if (!target) return null;
  return (
    <>
      <span className="block text-xs font-normal text-slate-600">Target {formatTarget(target.target)}</span>
      {STATUS_WORD[target.status] && (
        <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-xs font-bold ${STATUS_CELL[target.status]}`}>
          {STATUS_WORD[target.status]}{target.difference ? ` ${signed(target.difference)}` : ""}
        </span>
      )}
    </>
  );
}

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
    <details className="group border-t border-slate-300">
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

const isBelow = (r) => PERIODS.some(([key]) => Object.values(r.targets[key]).some((t) => t.status === "behind"));

/** Podcasts per school, apart from the target tables. */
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
  const all = [...podcasts.rows, { school: "total", label: "All podcasts", ...podcasts.total }];
  const rows = belowOnly ? all.filter(isBelow) : all;
  const missing = <span className="text-xs font-normal text-slate-600">Not available</span>;
  const number = "px-2 py-2.5 text-right align-top tabular-nums";
  const strong = (r) => (r.school === "total" ? "bg-slate-100 font-bold text-slate-900" : "");

  if (!rows.length) return <p className="text-sm text-slate-700">No podcast numbers are below target here.</p>;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-lg font-bold text-slate-900">Podcasts</h2>
        <p className="max-w-3xl text-sm text-slate-700">
          Episodes published on YouTube in these dates, with their views, likes and comments so far. Teasers are counted, but their views aren&apos;t included.
        </p>
      </div>
      <div className="overflow-hidden rounded-xl border border-slate-500 bg-white text-sm text-slate-800">
        <table className="hidden w-full table-fixed border-separate border-spacing-0 lg:table">
          <thead className="bg-[#E4EBF3] text-xs text-slate-900">
            <tr>
              <th scope="col" rowSpan={2} className={`w-[14%] border-b-2 border-b-slate-700 ${THICK} px-3 text-left`}>School</th>
              {PERIODS.map(([key, title, window], i) => (
                <th key={key} scope="colgroup" colSpan={COLUMNS.length} className={`${LINE} ${i ? "" : THICK} bg-[#D3DEEA] py-2`}>
                  <span className="text-sm">{title}</span>
                  <span className="block font-medium text-slate-700">{dates[window].label}</span>
                </th>
              ))}
            </tr>
            <tr>
              {PERIODS.flatMap(([key], i) =>
                COLUMNS.map(([field, title], j) => (
                  <th key={`${key} ${field}`} scope="col" className={`border-b-2 border-b-slate-700 px-2 py-2 text-right ${!i && j === COLUMNS.length - 1 ? THICK : ""}`}>{title}</th>
                ))
              )}
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>*]:border-b-0">
            {rows.map((r) => (
              <tr key={r.school || "none"} className={strong(r)}>
                <th scope="row" className={`${LINE} ${THICK} px-3 py-2.5 text-left align-top font-semibold text-slate-900`}>{r.label}</th>
                {PERIODS.map(([key], i) =>
                  r[key] ? (
                    COLUMNS.map(([field], j) => (
                      <td key={`${key} ${field}`} className={`${LINE} ${number} ${!i && j === COLUMNS.length - 1 ? THICK : ""}`}>
                        {show(r[key][field])}
                        <Against target={r.targets[key][field]} />
                      </td>
                    ))
                  ) : (
                    <td key={key} colSpan={COLUMNS.length} className={`${LINE} ${i ? "" : THICK} px-2 py-2.5 text-center`}>{missing}</td>
                  )
                )}
              </tr>
            ))}
          </tbody>
        </table>

        <table className="w-full table-fixed border-separate border-spacing-0 lg:hidden">
          <thead className="bg-[#E4EBF3] text-xs text-slate-900">
            <tr>
              <th scope="col" className={`${LINE} w-[34%] px-3 py-2 text-left`}>School</th>
              {PERIODS.map(([key, title, window]) => (
                <th key={key} scope="col" className={`${LINE} px-2 py-2 text-right`}>
                  {title}<span className="block font-medium text-slate-700">{dates[window].label}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="[&>tr:last-child>*]:border-b-0">
            {rows.map((r) => (
              <tr key={r.school || "none"} className={strong(r)}>
                <th scope="row" className={`${LINE} px-3 py-2 text-left align-top font-semibold text-slate-900`}>{r.label}</th>
                {PERIODS.map(([key]) => (
                  <td key={key} className={`${LINE} px-2 py-2 text-right align-top text-xs font-normal tabular-nums`}>
                    {r[key] ? COLUMNS.map(([field, title]) => (
                      <span key={field} className="block py-0.5">
                        {title} <b className="text-sm text-slate-900">{show(r[key][field])}</b>
                        <Against target={r.targets[key][field]} />
                      </span>
                    )) : missing}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>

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
