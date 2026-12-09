"use client";

import { useState } from "react";
import {
  Users,
  Eye,
  Video,
  TrendingUp,
  ThumbsUp,
  MessageSquare,
  RefreshCw,
  Loader2,
  AlertTriangle,
  ExternalLink,
  Search,
  Clock,
  Film,
} from "lucide-react";

function YoutubeIcon(props) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      {...props}
    >
      <path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.33z" />
      <polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02" />
    </svg>
  );
}
import { useAccount } from "@/lib/AccountContext";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { DEEP_INSIGHTS_CACHE_TTL_MS, formatCacheAge } from "@/lib/meta-cache";

const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString());

function fmtDuration(sec) {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${s}s`;
}

export default function YouTubeAnalytics() {
  const { activeAccount } = useAccount();
  const defaultChannel = activeAccount.youtubeChannel || "";
  const [channelInput, setChannelInput] = useState("");
  const [submittedChannel, setSubmittedChannel] = useState("");
  const effectiveChannel = submittedChannel || defaultChannel;

  const ytQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: `yt:${effectiveChannel || "none"}`,
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    enabled: Boolean(effectiveChannel),
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId: activeAccount.id });
      if (submittedChannel) params.set("channel", submittedChannel);
      if (force) params.set("refresh", "true");
      const res = await fetch(`/api/youtube/analytics?${params.toString()}`, { signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.error || "Failed to fetch YouTube analytics");
      return json;
    },
    shouldCache: (d) => Boolean(d && d.ok && d.configured && d.channel?.id),
  });

  const handleLookup = (e) => {
    e.preventDefault();
    setSubmittedChannel(channelInput.trim());
  };

  const data = ytQuery.data;
  const channel = data?.channel;
  const recent = data?.recentSummary;
  const topVideos = data?.topVideos || [];

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-8 animate-fade-in">
      {/* Header + Channel Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-red-600 text-white flex items-center justify-center shadow-md shadow-red-200 dark:shadow-none">
            <YoutubeIcon className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              YouTube Analytics
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
              {activeAccount.name} · Measured channel &amp; video performance via YouTube Data API v3
            </p>
          </div>
        </div>

        <form onSubmit={handleLookup} className="flex items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={channelInput}
              onChange={(e) => setChannelInput(e.target.value)}
              placeholder={defaultChannel || "@channel or UC... ID"}
              className="pl-8 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 w-56 outline-none focus:border-red-500"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-all cursor-pointer"
          >
            Load
          </button>
          {effectiveChannel && (
            <button
              type="button"
              onClick={() => ytQuery.refresh()}
              disabled={ytQuery.refreshing}
              title={ytQuery.fetchedAt ? `Synced ${formatCacheAge(ytQuery.fetchedAt)}` : "Refresh"}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${ytQuery.refreshing ? "animate-spin" : ""}`} />
              <span>{ytQuery.refreshing ? "Syncing" : ytQuery.fetchedAt ? formatCacheAge(ytQuery.fetchedAt) : "Sync"}</span>
            </button>
          )}
        </form>
      </div>

      {!effectiveChannel && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center space-y-3">
          <YoutubeIcon className="w-12 h-12 text-red-500/40 mx-auto" />
          <h4 className="text-base font-black text-slate-800 dark:text-white">
            No YouTube Channel Linked to {activeAccount.name}
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Enter a channel <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">@handle</code> above, or ask an Admin to save the channel under <strong>Admin Portal → Accounts</strong>.
          </p>
        </div>
      )}

      {effectiveChannel && ytQuery.loading && (
        <div className="flex items-center justify-center py-20 gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-red-500" />
          <span className="text-sm font-bold text-slate-500">Loading YouTube channel metrics...</span>
        </div>
      )}

      {effectiveChannel && !ytQuery.loading && ytQuery.error && (
        <div className="bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded-3xl p-6 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-black text-rose-800 dark:text-rose-200">Unable to load YouTube Analytics</p>
            <p className="text-xs text-rose-600 dark:text-rose-300">{ytQuery.error}</p>
          </div>
        </div>
      )}

      {channel && (
        <>
          {/* Channel Identity Strip */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              {channel.thumbnail && (
                <img
                  src={channel.thumbnail}
                  alt={channel.title}
                  className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
                />
              )}
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="text-lg font-black text-slate-900 dark:text-white">{channel.title}</h4>
                  {channel.handle && (
                    <span className="text-xs font-bold text-red-600 bg-red-50 dark:bg-red-950/40 px-2 py-0.5 rounded-lg">
                      {channel.handle}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-1 max-w-xl mt-0.5">
                  {channel.description || "YouTube Channel"}
                </p>
              </div>
            </div>
            <a
              href={channel.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-xs font-bold text-slate-700 dark:text-slate-200 shrink-0"
            >
              <span>Open Channel</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-red-50 dark:bg-red-950/50 text-red-600 flex items-center justify-center">
                  <Users className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Subscribers</p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(channel.subscribers)}</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 flex items-center justify-center">
                  <Eye className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total Channel Views</p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(channel.totalViews)}</p>
              <p className="text-[11px] text-slate-500 mt-1">
                Last {recent?.videosAnalyzed || 0} uploads: {fmtInt(recent?.recentViews)} views
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 flex items-center justify-center">
                  <Video className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total Videos</p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(channel.videoCount)}</p>
              <p className="text-[11px] text-slate-500 mt-1">
                Avg {fmtInt(recent?.avgViewsPerVideo)} views / recent video
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Recent Engagement Rate</p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                {recent?.engagementRate != null ? `${recent.engagementRate.toFixed(2)}%` : "—"}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {fmtInt(recent?.recentLikes)} likes · {fmtInt(recent?.recentComments)} comments
              </p>
            </div>
          </div>

          {/* Shorts vs Long Breakdown */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">YouTube Shorts (≤ 60s)</p>
                <p className="text-xl font-black text-slate-900 dark:text-white mt-1">
                  {recent?.shortsCount || 0} videos
                </p>
                <p className="text-xs text-slate-500 mt-0.5">Avg {fmtInt(recent?.shortsAvgViews)} views / Short</p>
              </div>
              <Film className="w-8 h-8 text-rose-500/70" />
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm flex items-center justify-between">
              <div>
                <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Long-Form Videos (&gt; 60s)</p>
                <p className="text-xl font-black text-slate-900 dark:text-white mt-1">
                  {recent?.longCount || 0} videos
                </p>
                <p className="text-xs text-slate-500 mt-0.5">Avg {fmtInt(recent?.longAvgViews)} views / video</p>
              </div>
              <Clock className="w-8 h-8 text-indigo-500/70" />
            </div>
          </div>

          {/* Top Recent Videos */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-black text-slate-900 dark:text-white">
                Top Performing Recent Uploads
              </h4>
              <span className="text-[11px] font-bold text-slate-400">
                From last {recent?.videosAnalyzed || 0} uploads
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {topVideos.map((v) => (
                <a
                  key={v.id}
                  href={v.url}
                  target="_blank"
                  rel="noreferrer"
                  className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60 hover:border-red-300 transition-all flex gap-3.5 group"
                >
                  {v.thumbnail && (
                    <img
                      src={v.thumbnail}
                      alt={v.title}
                      className="w-28 h-16 rounded-xl object-cover shrink-0 bg-slate-200"
                    />
                  )}
                  <div className="min-w-0 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center gap-1.5 mb-1">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${v.isShort ? "bg-rose-100 text-rose-700" : "bg-indigo-100 text-indigo-700"}`}>
                          {v.isShort ? "Short" : "Video"}
                        </span>
                        <span className="text-[10px] font-bold text-slate-400">{fmtDuration(v.durationSeconds)}</span>
                      </div>
                      <p className="text-xs font-bold text-slate-800 dark:text-slate-100 line-clamp-2 group-hover:text-red-600 transition-colors">
                        {v.title}
                      </p>
                    </div>
                    <div className="flex items-center gap-3 text-[11px] font-bold text-slate-500 mt-1.5">
                      <span className="flex items-center gap-1"><Eye className="w-3 h-3" /> {fmtInt(v.views)}</span>
                      <span className="flex items-center gap-1"><ThumbsUp className="w-3 h-3" /> {fmtInt(v.likes)}</span>
                      <span className="flex items-center gap-1"><MessageSquare className="w-3 h-3" /> {fmtInt(v.comments)}</span>
                    </div>
                  </div>
                </a>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
