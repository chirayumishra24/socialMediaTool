"use client";

import { useState } from "react";
import { CalendarDays, ExternalLink } from "lucide-react";
import { buildMonthlyBreakdown } from "@/lib/monthly-breakdown";

const fmtInt = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n).toLocaleString() : "—");

/**
 * Month-by-month posts with views, likes and comments, plus that month's
 * averages. Covers the most recent posts loaded (50); the oldest month may be
 * partial and says so.
 * @param {{ items: object[], unit?: string }} props  items from instagramMonthlyItems / youtubeMonthlyItems
 */
export default function MonthlyBreakdownPanel({ items, unit = "posts" }) {
  const months = buildMonthlyBreakdown(items);
  const [picked, setPicked] = useState(null);
  const current = months.find((m) => m.month === picked) || months[0] || null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <CalendarDays className="w-4 h-4 text-slate-500" />
          <h5 className="text-sm font-black text-slate-900 dark:text-white">Monthly breakdown</h5>
        </div>
        {months.length > 0 && (
          <select
            value={current?.month || ""}
            onChange={(e) => setPicked(e.target.value)}
            className="px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            {months.map((m) => (
              <option key={m.month} value={m.month}>
                {m.label} ({m.count} {unit})
              </option>
            ))}
          </select>
        )}
      </div>

      {!current ? (
        <p className="text-xs text-slate-500 py-4 text-center">No {unit} loaded yet.</p>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: unit === "videos" ? "Videos" : "Posts", value: current.count, sub: current.label },
              { label: "Avg views", value: current.views.avg, sub: `${fmtInt(current.views.total)} total` },
              { label: "Avg likes", value: current.likes.avg, sub: `${fmtInt(current.likes.total)} total` },
              { label: "Avg comments", value: current.comments.avg, sub: `${fmtInt(current.comments.total)} total` },
            ].map((c) => (
              <div key={c.label} className="rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{c.label}</p>
                <p className="text-xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(c.value)}</p>
                <p className="text-[10px] text-slate-500">{c.sub}</p>
              </div>
            ))}
          </div>

          {(current.partial || current.views.measured < current.count) && (
            <p className="text-[11px] text-amber-700 dark:text-amber-400">
              {current.partial ? `Partial month: only the most recent ${unit} are loaded, so older ones from ${current.label} are missing. ` : ""}
              {current.views.measured < current.count ? `Views measured for ${current.views.measured} of ${current.count} ${unit}; the average uses those only.` : ""}
            </p>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="text-[10px] font-black text-slate-400 uppercase tracking-wider text-left">
                <tr>
                  <th className="py-2 pr-3">Published</th>
                  <th className="py-2 px-3">Title</th>
                  <th className="py-2 px-3">Format</th>
                  <th className="py-2 px-3 text-right">Views</th>
                  <th className="py-2 px-3 text-right">Likes</th>
                  <th className="py-2 px-3 text-right">Comments</th>
                  <th className="py-2 pl-3 text-right">Link</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {current.items.map((i) => (
                  <tr key={i.id}>
                    <td className="py-2 pr-3 whitespace-nowrap text-slate-500">{String(i.date).slice(0, 10)}</td>
                    <td className="py-2 px-3 max-w-xs">
                      <span className="line-clamp-1 text-slate-700 dark:text-slate-200">{i.title || "—"}</span>
                    </td>
                    <td className="py-2 px-3 text-slate-500">{i.format || "—"}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(i.views)}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(i.likes)}</td>
                    <td className="py-2 px-3 text-right font-mono">{fmtInt(i.comments)}</td>
                    <td className="py-2 pl-3 text-right">
                      {i.url ? (
                        <a href={i.url} target="_blank" rel="noreferrer" className="text-blue-600 inline-flex">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
                <tr className="font-bold bg-slate-50 dark:bg-slate-800/50">
                  <td className="py-2 pr-3" colSpan={3}>
                    Average ({current.count} {unit})
                  </td>
                  <td className="py-2 px-3 text-right font-mono">{fmtInt(current.views.avg)}</td>
                  <td className="py-2 px-3 text-right font-mono">{fmtInt(current.likes.avg)}</td>
                  <td className="py-2 px-3 text-right font-mono">{fmtInt(current.comments.avg)}</td>
                  <td />
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
