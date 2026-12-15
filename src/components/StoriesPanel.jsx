"use client";

import { ExternalLink } from "lucide-react";
import MetricIssueNote from "@/components/MetricIssueNote";

const fmtInt = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n).toLocaleString() : "—");
const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

const TOTALS = [
  { key: "views", label: "Views" },
  { key: "reach", label: "Reach" },
  { key: "replies", label: "Replies" },
  { key: "shares", label: "Shares" },
  { key: "navigation", label: "Taps & exits" },
  { key: "profileVisits", label: "Profile visits" },
];

/**
 * Instagram Stories saved by the tool. Meta reports a story only while it is
 * live (24 hours), so only stories the tool saw are listed — earlier ones
 * can't be recovered.
 * @param {{ data: object|null, loading: boolean, error: string|null, weekLabel: string|null }} props
 */
export default function StoriesPanel({ data, loading, error, weekLabel }) {
  const stories = Array.isArray(data?.stories) ? data.stories : [];
  const summary = data?.summary;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
      <div>
        <h5 className="text-sm font-black text-slate-900 dark:text-white">
          Stories {weekLabel ? `(${weekLabel})` : "(last 28 days)"}
        </h5>
        <p className="text-[11px] text-slate-500 mt-0.5">
          Meta only reports a story while it is live (24 hours). The tool saves live stories every hour, so stories that
          expired before saving started can&apos;t be recovered.
        </p>
      </div>

      {data?.captureError && <MetricIssueNote issue={data.captureError} />}

      {!data && error ? (
        <MetricIssueNote issue={{ message: String(error) }} />
      ) : !data ? (
        <p className="text-xs text-slate-500 py-4 text-center">{loading ? "Loading stories…" : "No story data yet."}</p>
      ) : !stories.length ? (
        <p className="text-xs text-slate-500 py-4 text-center">No stories saved for this period yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-3 lg:grid-cols-6 gap-3">
            {TOTALS.map((t) => (
              <div key={t.key} className="rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{t.label}</p>
                <p className="text-lg font-black text-slate-900 dark:text-white mt-1">{fmtInt(summary?.totals?.[t.key])}</p>
                <p className="text-[10px] text-slate-500">avg {fmtInt(summary?.averages?.[t.key])} / story</p>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[10px] font-black text-slate-400 uppercase tracking-wider text-left">
                <tr>
                  <th className="py-2 pr-3">Published</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3 text-right">Views</th>
                  <th className="py-2 px-3 text-right">Reach</th>
                  <th className="py-2 px-3 text-right">Replies</th>
                  <th className="py-2 px-3 text-right">Shares</th>
                  <th className="py-2 px-3 text-right">Profile visits</th>
                  <th className="py-2 pl-3 text-right">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {stories.map((s) => (
                  <tr key={s.storyId}>
                    <td className="py-2 pr-3 text-slate-700 dark:text-slate-200">{fmtTime(s.timestamp)}</td>
                    <td className="py-2 px-3 text-slate-500">{s.mediaType || "—"}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(s.metrics?.views)}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(s.metrics?.reach)}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(s.metrics?.replies)}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(s.metrics?.shares)}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(s.metrics?.profileVisits)}</td>
                    <td className="py-2 pl-3 text-right">
                      {s.permalink ? (
                        <a href={s.permalink} target="_blank" rel="noreferrer" className="text-pink-600 inline-flex">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
