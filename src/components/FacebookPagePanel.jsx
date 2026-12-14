"use client";

import { RefreshCw, FileSpreadsheet, ExternalLink } from "lucide-react";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { exportToXlsx } from "@/lib/export/excel-exporter";
import { FB_ADDITIVE_METRICS, FB_UNIQUE_METRIC, buildFacebookSheets } from "@/lib/meta/facebook-metrics";
import MetricIssueNote from "@/components/MetricIssueNote";

const fmtInt = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n).toLocaleString() : "—");

const CARDS = [
  ...FB_ADDITIVE_METRICS.filter((m) => m.id !== "page_daily_unfollows_unique"),
  FB_UNIQUE_METRIC,
];

/**
 * Facebook Page analytics for the active account: 7/28-day page metrics,
 * recent post engagement and an Excel export. A metric Meta refuses shows
 * its reason instead of a blank.
 */
export default function FacebookPagePanel({ accountId, accountName }) {
  const query = useCachedMeta({
    accountId,
    cacheKey: "fb_overview",
    enabled: Boolean(accountId),
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId });
      if (force) params.set("refresh", "true");
      const res = await fetch(`/api/meta/facebook/insights?${params.toString()}`, { signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) {
        throw new Error([json.error || "Failed to load Facebook Page analytics", json.fix].filter(Boolean).join(" — "));
      }
      return json;
    },
    shouldCache: (d) => Boolean(d?.ok && d.profile),
  });

  const data = query.data;
  const metrics = data?.metrics || {};
  const issueFor = (id) => data?.metricErrors?.[id] || null;
  const posts = data?.posts;

  const handleExport = () => {
    const slug = String(accountName || accountId).toLowerCase().replace(/[^a-z0-9]+/g, "_");
    exportToXlsx(`${slug}_facebook_page_analysis`, buildFacebookSheets({ pageName: data?.profile?.name, overview: data }));
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h5 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
            Facebook Page
            {data?.profile?.pageUrl && (
              <a href={data.profile.pageUrl} target="_blank" rel="noreferrer" className="text-blue-600 inline-flex items-center gap-1 text-xs font-bold">
                {data.profile.name} <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </h5>
          {data?.profile && (
            <p className="text-[11px] text-slate-500 mt-0.5">
              {fmtInt(data.profile.followers)} followers
              {data.stale ? " · showing last saved data (Meta is not responding)" : ""}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => query.refresh()}
            disabled={query.refreshing}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${query.refreshing ? "animate-spin" : ""}`} /> Sync
          </button>
          <button
            type="button"
            onClick={handleExport}
            disabled={!data?.profile}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" /> Export Excel
          </button>
        </div>
      </div>

      {!data && query.error ? (
        <MetricIssueNote issue={{ message: String(query.error) }} />
      ) : !data ? (
        <p className="text-xs text-slate-500 py-4 text-center">{query.loading ? "Loading Facebook Page analytics…" : "No Facebook Page data yet."}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            {CARDS.map((m) => (
              <div key={m.id} className="rounded-2xl border border-slate-200/80 dark:border-slate-800 p-3">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{m.label}</p>
                <p className="text-xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(metrics[m.id]?.last28)}</p>
                <p className="text-[10px] text-slate-500">28 days · 7d {fmtInt(metrics[m.id]?.last7)}</p>
                <MetricIssueNote issue={issueFor(m.id)} />
              </div>
            ))}
          </div>

          {posts?.postsAnalyzed > 0 ? (
            <div className="space-y-2">
              <p className="text-[11px] text-slate-500">
                Last {posts.postsAnalyzed} posts: avg {fmtInt(posts.avgReactions)} reactions · {fmtInt(posts.avgComments)} comments ·{" "}
                {fmtInt(posts.avgShares)} shares per post
              </p>
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {posts.topPosts.map((p) => (
                  <li key={p.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                    <span className="line-clamp-1 text-slate-700 dark:text-slate-200">
                      <span className="font-bold text-slate-500 mr-2">{p.timestamp ? String(p.timestamp).slice(0, 10) : ""}</span>
                      {p.message || `(${p.contentType})`}
                    </span>
                    <span className="shrink-0 font-bold text-slate-700 dark:text-slate-300">
                      {fmtInt(p.engagement)} eng.
                      {p.url && (
                        <a href={p.url} target="_blank" rel="noreferrer" className="ml-2 text-blue-600 inline-flex">
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <MetricIssueNote issue={issueFor("posts") || { message: "No recent Facebook posts found." }} />
          )}
        </>
      )}
    </div>
  );
}
