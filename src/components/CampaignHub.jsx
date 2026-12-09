"use client";

import { useMemo } from "react";
import { Download, Award, Hash, Layers, FileSpreadsheet, Loader2, AlertTriangle, RefreshCw } from "lucide-react";
import { exportToCSV } from "@/lib/export/excel-exporter";
import { useAccount } from "@/lib/AccountContext";
import { useToast } from "@/components/ui/Toast";
import { summarizePosts, hashtagLift, interactionsOf } from "@/lib/post-metrics";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { formatCacheAge } from "@/lib/meta-cache";

const NO_POSTS = [];
const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString());

/**
 * Campaigns are hashtag groups taken from the account's own recent posts:
 * every number here is measured likes and comments. Nothing is seeded.
 */
export default function CampaignHub() {
  const toast = useToast();
  const { activeAccount } = useAccount();

  const liveQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: `scrape:${activeAccount.defaultUsername}`,
    fetcher: async (force, signal) => {
      const res = await fetch("/api/meta/instagram/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: activeAccount.defaultUsername,
          accountId: activeAccount.id,
          forceRefresh: Boolean(force),
        }),
        signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    },
  });

  const data = liveQuery.data;
  const loading = liveQuery.loading;
  const posts = data?.posts?.length ? data.posts : NO_POSTS;
  const followers = data?.profile?.followers || null;
  const handle = data?.profile?.username || activeAccount.defaultUsername;
  const problem = !loading ? liveQuery.error || (posts.length ? null : data?.reason || "No posts were returned for this account.") : null;

  const summary = useMemo(() => summarizePosts(posts, followers), [posts, followers]);
  const campaigns = useMemo(() => hashtagLift(posts, { minPosts: 2, limit: 20 }), [posts]);
  const filePrefix = `${activeAccount.shortName}_${new Date().toISOString().slice(0, 10)}`;

  const handleExportCampaigns = () => {
    if (!campaigns.length) return;
    exportToCSV(
      `${filePrefix}_hashtag_campaigns`,
      campaigns.map((c) => ({
        Hashtag: c.tag,
        Posts: c.posts,
        "Avg Interactions (likes+comments)": Math.round(c.avgInteractions),
        "Lift vs Account Average": c.lift.toFixed(2),
      }))
    );
    toast.success("Report Exported", `${filePrefix}_hashtag_campaigns.csv downloaded.`);
  };

  const handleExportPosts = () => {
    if (!posts.length) return;
    // Only measured fields: the media list has no reach, saves or shares.
    exportToCSV(
      `${filePrefix}_instagram_posts`,
      posts.map((p) => ({
        "Post ID": p.id,
        "Content Type": p.contentType,
        Likes: p.likes,
        Comments: p.comments,
        "Published Date": p.timestamp ? new Date(p.timestamp).toISOString().slice(0, 10) : "",
        Hashtags: (p.hashtags || []).join(" "),
        "Caption Snippet": (p.caption || "").slice(0, 100).replace(/\n/g, " "),
        Permalink: p.url || "",
      }))
    );
    toast.success("Posts Exported", `${filePrefix}_instagram_posts.csv downloaded.`);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-20">
        <Loader2 className="w-8 h-8 text-indigo-500 animate-spin" />
        <span className="ml-3 text-sm font-bold text-slate-500">Loading posts for @{activeAccount.defaultUsername}…</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Header & Export Actions */}
      <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 p-6 rounded-[2rem] shadow-premium flex flex-col md:flex-row md:items-center md:justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-extrabold text-[#0B192C] dark:text-white">Campaigns & Audience Hub</h2>
            <span
              className={`px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase border ${
                problem
                  ? "bg-amber-50 text-amber-700 border-amber-200"
                  : "bg-emerald-50 text-emerald-700 border-emerald-200"
              }`}
            >
              @{handle} {problem ? "· no data" : "· measured"}
            </span>
          </div>
          <p className="text-xs text-slate-400 font-semibold mt-1">
            Hashtag campaigns from your {summary.postCount || 0} most recent posts. Likes and comments only — reach and saves need Analytics → Deep Insights.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => liveQuery.refresh()}
            disabled={liveQuery.refreshing}
            title={liveQuery.fetchedAt ? `Last synced ${formatCacheAge(liveQuery.fetchedAt)}` : "Refresh from Meta"}
            className="px-4 py-3 rounded-2xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-40 text-slate-700 dark:text-slate-200 text-xs font-black uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${liveQuery.refreshing ? "animate-spin" : ""}`} />
            {liveQuery.refreshing ? "Syncing" : liveQuery.fetchedAt ? formatCacheAge(liveQuery.fetchedAt) : "Refresh"}
          </button>
          <button
            onClick={handleExportCampaigns}
            disabled={!campaigns.length}
            className="px-5 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg transition-all cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export Campaigns (.CSV)
          </button>
          <button
            onClick={handleExportPosts}
            disabled={!posts.length}
            className="px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-black uppercase tracking-wider flex items-center gap-2 shadow-lg transition-all cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Export {posts.length} Posts (.CSV)
          </button>
        </div>
      </div>

      {problem && (
        <div className="flex items-start gap-3 p-4 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200 rounded-2xl text-xs font-bold">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{problem}</span>
        </div>
      )}

      {/* Measured summary cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <SummaryCard
          icon={<Layers className="w-6 h-6" />}
          tone="bg-indigo-50 text-indigo-600"
          label="Posts Analyzed"
          value={summary.postCount ? `${summary.postCount} posts` : "—"}
          detail={
            summary.postCount
              ? `${fmtInt(summary.avgInteractions)} avg interactions${summary.engagementRate != null ? ` · ${summary.engagementRate.toFixed(2)}% of followers` : ""}`
              : "No posts loaded"
          }
        />
        <SummaryCard
          icon={<Hash className="w-6 h-6" />}
          tone="bg-purple-50 text-purple-600"
          label="Strongest Hashtag Campaign"
          value={campaigns[0]?.tag || "—"}
          detail={campaigns[0] ? `${campaigns[0].lift.toFixed(1)}× average over ${campaigns[0].posts} posts` : "Needs a tag used on 2+ posts"}
        />
        <SummaryCard
          icon={<Award className="w-6 h-6" />}
          tone="bg-emerald-50 text-emerald-600"
          label="Best Format"
          value={summary.topFormat?.label || "—"}
          detail={summary.topFormat ? `${fmtInt(summary.topFormat.avgInteractions)} avg interactions over ${summary.topFormat.count} posts` : "No posts loaded"}
        />
      </div>

      {/* Campaigns table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 rounded-[2rem] p-6 shadow-sm overflow-hidden">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-sm font-extrabold text-[#0B192C] dark:text-white">Hashtag Campaign Performance</h3>
          <span className="text-[10px] font-bold text-slate-400 uppercase">{campaigns.length} campaigns · tags on 2+ posts</span>
        </div>
        {campaigns.length === 0 ? (
          <p className="text-xs font-bold text-slate-400 text-center py-10">
            {problem || "No hashtag appears on two or more of your recent posts yet."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                  <th className="pb-3">Hashtag</th>
                  <th className="pb-3">Posts</th>
                  <th className="pb-3">Avg Interactions</th>
                  <th className="pb-3">Best Post</th>
                  <th className="pb-3" title="Avg interactions on these posts ÷ your average post">vs Your Average</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200">
                {campaigns.map((c) => {
                  const best = posts
                    .filter((p) => (p.hashtags || []).some((h) => String(h).toLowerCase() === c.tag))
                    .sort((a, b) => interactionsOf(b) - interactionsOf(a))[0];
                  return (
                    <tr key={c.tag} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-all">
                      <td className="py-4 font-extrabold text-[#0B192C] dark:text-white">{c.tag}</td>
                      <td className="py-4 font-bold">{c.posts}</td>
                      <td className="py-4 font-bold text-rose-500">{fmtInt(c.avgInteractions)}</td>
                      <td className="py-4 text-slate-500 max-w-xs truncate">
                        {best?.url ? (
                          <a href={best.url} target="_blank" rel="noreferrer" className="hover:underline">
                            {(best.caption || "(no caption)").slice(0, 60)}
                          </a>
                        ) : (
                          (best?.caption || "—").slice(0, 60)
                        )}
                      </td>
                      <td className="py-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-[9px] font-black uppercase border ${
                            c.lift >= 1.25
                              ? "bg-emerald-50 text-emerald-600 border-emerald-200"
                              : c.lift <= 0.8
                                ? "bg-rose-50 text-rose-600 border-rose-200"
                                : "bg-blue-50 text-blue-600 border-blue-200"
                          }`}
                        >
                          {c.lift.toFixed(2)}×
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

function SummaryCard({ icon, tone, label, value, detail }) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-100 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex items-start gap-4">
      <div className={`w-12 h-12 rounded-2xl ${tone} flex items-center justify-center shrink-0`}>{icon}</div>
      <div className="min-w-0">
        <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">{label}</p>
        <h3 className="text-base font-extrabold text-[#0B192C] dark:text-white mt-0.5 truncate">{value}</h3>
        <p className="text-xs text-slate-500 mt-1">{detail}</p>
      </div>
    </div>
  );
}
