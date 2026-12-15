"use client";

import { useState, useEffect, useMemo } from "react";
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
  Link2,
  Unlink,
  CheckCircle2,
  Globe,
  Share2,
  Compass,
  FileSpreadsheet,
} from "lucide-react";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";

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
import { useAuth } from "@/lib/AuthContext";
import { useAccount } from "@/lib/AccountContext";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { DEEP_INSIGHTS_CACHE_TTL_MS, formatCacheAge } from "@/lib/meta-cache";
import { exportToXlsx } from "@/lib/export/excel-exporter";
import HistoryPanel from "@/components/HistoryPanel";
import { attachVideoStats } from "@/lib/youtube/video-stats";
import MonthlyBreakdownPanel from "@/components/MonthlyBreakdownPanel";
import { youtubeMonthlyItems } from "@/lib/monthly-breakdown";
import { buildYouTubeSheets } from "@/lib/export/analytics-workbook";
import { filterItemsByWeek } from "@/lib/week-filter";
import WeekCalendarFilter from "@/components/WeekCalendarFilter";

const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString());

function fmtDuration(sec) {
  if (!sec || sec <= 0) return "—";
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : `${s}s`;
}

export default function YouTubeAnalytics() {
  const { hasFullStudio } = useAuth();
  const { activeAccount, accountsReady = true } = useAccount();
  const defaultChannel = activeAccount.youtubeChannel || "";
  const [channelInput, setChannelInput] = useState("");
  const [submittedChannel, setSubmittedChannel] = useState("");
  const [oauthBanner, setOauthBanner] = useState(null);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [videoFormatFilter, setVideoFormatFilter] = useState("all"); // "all" | "short" | "long"
  const [videoSortBy, setVideoSortBy] = useState("views"); // "views" | "engagement" | "likes" | "date"
  const [videoViewMode, setVideoViewMode] = useState("table"); // "table" | "cards"
  const [v2ChartMetric, setV2ChartMetric] = useState("views"); // "views" | "minutesWatched" | "netSubscribers"
  const [selectedWeek, setSelectedWeek] = useState(null);

  useEffect(() => {
    setChannelInput("");
    setSubmittedChannel("");
  }, [activeAccount.id]);

  const weekKey = selectedWeek ? `:${selectedWeek.startDate}:${selectedWeek.endDate}` : "";

  const ytQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: `yt_v2:${submittedChannel || defaultChannel || "oauth"}${weekKey}`,
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    enabled: accountsReady,
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId: activeAccount.id });
      if (submittedChannel) params.set("channel", submittedChannel);
      if (selectedWeek?.startDate && selectedWeek?.endDate) {
        params.set("startDate", selectedWeek.startDate);
        params.set("endDate", selectedWeek.endDate);
      }
      if (force) params.set("refresh", "true");
      const res = await fetch(`/api/youtube/analytics?${params.toString()}`, { signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.error || "Failed to fetch YouTube analytics");
      return json;
    },
    shouldCache: (d) => Boolean(d && d.ok && d.configured && d.channel?.id),
  });

  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const ytAuth = url.searchParams.get("youtube_auth");
    if (!ytAuth) return;
    const msg = url.searchParams.get("message");
    const ch = url.searchParams.get("yt_channel");
    url.searchParams.delete("youtube_auth");
    url.searchParams.delete("message");
    url.searchParams.delete("yt_channel");
    url.searchParams.delete("account");
    window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);

    if (ytAuth === "success") {
      setOauthBanner({
        type: "success",
        text: ch
          ? `Connected YouTube channel "${ch}" for Analytics API v2.`
          : "Connected YouTube Studio Analytics (v2).",
      });
      ytQuery.refresh();
    } else {
      setOauthBanner({
        type: "error",
        text: msg || "YouTube authorization did not complete.",
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnectV2 = async () => {
    setConnecting(true);
    try {
      const res = await fetch(`/api/youtube/auth?accountId=${encodeURIComponent(activeAccount.id)}`);
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.loginUrl) {
        throw new Error(json.error || "Failed to start YouTube OAuth flow");
      }
      window.location.href = json.loginUrl;
    } catch (err) {
      setOauthBanner({ type: "error", text: err.message });
      setConnecting(false);
    }
  };

  const handleDisconnectV2 = async () => {
    setDisconnecting(true);
    try {
      const res = await fetch(`/api/youtube/auth?accountId=${encodeURIComponent(activeAccount.id)}`, {
        method: "DELETE",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || "Failed to disconnect YouTube");
      }
      setOauthBanner({ type: "success", text: "Disconnected YouTube Studio OAuth token." });
      ytQuery.refresh();
    } catch (err) {
      setOauthBanner({ type: "error", text: err.message });
    } finally {
      setDisconnecting(false);
    }
  };

  const handleLookup = (e) => {
    e.preventDefault();
    setSubmittedChannel(channelInput.trim());
  };

  const data = ytQuery.data;
  const channel = data?.channel;
  // Shares and reach (thumbnail impressions) come from Studio, for the connected channel's uploads only.
  const allRecentVideos = useMemo(
    () => attachVideoStats(data?.recentVideos || [], data?.videoStats),
    [data?.recentVideos, data?.videoStats]
  );
  const hasVideoStats = Boolean(data?.videoStats?.connected);
  const recentVideos = useMemo(
    () =>
      selectedWeek
        ? filterItemsByWeek(allRecentVideos, selectedWeek.startDate, selectedWeek.endDate, (v) => v?.publishedAt)
        : allRecentVideos,
    [allRecentVideos, selectedWeek]
  );
  const recent = useMemo(() => {
    if (!selectedWeek) return data?.recentSummary;
    const count = recentVideos.length;
    const recentViews = recentVideos.reduce((s, v) => s + (v.views || 0), 0);
    const recentLikes = recentVideos.reduce((s, v) => s + (v.likes || 0), 0);
    const recentComments = recentVideos.reduce((s, v) => s + (v.comments || 0), 0);
    const shorts = recentVideos.filter((v) => v.isShort);
    const longs = recentVideos.filter((v) => !v.isShort);
    const avgOf = (arr) =>
      arr.length ? Math.round(arr.reduce((s, v) => s + (v.views || 0), 0) / arr.length) : 0;
    return {
      videosAnalyzed: count,
      recentViews,
      recentLikes,
      recentComments,
      avgViewsPerVideo: count ? Math.round(recentViews / count) : 0,
      engagementRate:
        recentViews > 0 ? Math.round(((recentLikes + recentComments) / recentViews) * 10000) / 100 : null,
      shortsCount: shorts.length,
      longCount: longs.length,
      shortsAvgViews: avgOf(shorts),
      longAvgViews: avgOf(longs),
    };
  }, [selectedWeek, data?.recentSummary, recentVideos]);
  const topVideos = useMemo(() => {
    if (!selectedWeek) return data?.topVideos || [];
    return [...recentVideos].sort((a, b) => (b.views || 0) - (a.views || 0));
  }, [selectedWeek, data?.topVideos, recentVideos]);
  const v2 = data?.v2;
  const v2Connected = Boolean(v2?.connected);
  const v2Overview = v2?.overview;
  const hasAnyTarget = Boolean(submittedChannel || defaultChannel || v2Connected || data?.configured);
  const canExport = Boolean(channel || recentVideos.length || v2Overview);

  const handleExport = () => {
    const fileStem = submittedChannel ? submittedChannel.replace(/[^\w.-]/g, "") || "channel" : activeAccount.id;
    exportToXlsx(
      `${fileStem}_youtube_analysis`,
      buildYouTubeSheets({ accountName: submittedChannel ? channel?.title || submittedChannel : activeAccount.name, data })
    );
  };

  const filteredSortedVideos = useMemo(() => {
    const filtered = recentVideos.filter((v) => {
      if (videoFormatFilter === "short") return v.isShort;
      if (videoFormatFilter === "long") return !v.isShort;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (videoSortBy === "engagement") return (b.engagementRate || 0) - (a.engagementRate || 0);
      if (videoSortBy === "likes") return (b.likes || 0) - (a.likes || 0);
      if (videoSortBy === "shares") return (b.shares ?? -1) - (a.shares ?? -1);
      if (videoSortBy === "reach") return (b.impressions ?? -1) - (a.impressions ?? -1);
      if (videoSortBy === "date") return String(b.publishedAt || "").localeCompare(String(a.publishedAt || ""));
      return (b.views || 0) - (a.views || 0);
    });
  }, [recentVideos, videoFormatFilter, videoSortBy]);

  const formatCompareChart = useMemo(() => {
    if (!recent) return [];
    return [
      { format: "Shorts (≤60s)", avgViews: recent.shortsAvgViews || 0, count: recent.shortsCount || 0, color: "#E11D48" },
      { format: "Long (>60s)", avgViews: recent.longAvgViews || 0, count: recent.longCount || 0, color: "#4F46E5" },
    ];
  }, [recent]);

  const topUploadBars = useMemo(
    () =>
      topVideos.slice(0, 8).map((v, idx) => ({
        name: v.title?.length > 18 ? `${v.title.slice(0, 18)}…` : v.title || `#${idx + 1}`,
        views: v.views || 0,
        likes: v.likes || 0,
        color: v.isShort ? "#E11D48" : "#DC2626",
      })),
    [topVideos]
  );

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
              {activeAccount.name} · Measured Data API v3 {v2Connected ? "+ Studio Analytics API v2" : "channel & video performance"}
            </p>
          </div>
        </div>

        <form onSubmit={handleLookup} className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={channelInput}
              onChange={(e) => setChannelInput(e.target.value)}
              placeholder={defaultChannel || "@channel or UC... ID"}
              className="pl-8 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 w-52 outline-none focus:border-red-500"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-all cursor-pointer"
          >
            Load
          </button>
          {hasAnyTarget && (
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
          {hasAnyTarget && (
            <button
              type="button"
              onClick={handleExport}
              disabled={!canExport}
              title={canExport ? "Download this analysis as an Excel workbook" : "Load data before exporting"}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          )}
          {hasFullStudio && (
            v2Connected ? (
              <button
                type="button"
                onClick={handleDisconnectV2}
                disabled={disconnecting}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 hover:bg-rose-50 text-emerald-700 hover:text-rose-700 border border-emerald-200 hover:border-rose-200 text-xs font-bold transition-all cursor-pointer"
                title="Disconnect YouTube Analytics API v2 OAuth"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>{disconnecting ? "Disconnecting..." : "v2 Connected"}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectV2}
                disabled={connecting}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 text-white text-xs font-bold transition-all cursor-pointer shadow-sm"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>{connecting ? "Redirecting..." : "Connect v2 Studio"}</span>
              </button>
            )
          )}
        </form>
      </div>

      {hasAnyTarget && (
        <WeekCalendarFilter
          selectedWeek={selectedWeek}
          onChange={setSelectedWeek}
          accent="red"
        />
      )}

      {oauthBanner && (
        <div
          className={`rounded-2xl p-4 flex items-center justify-between gap-3 border text-xs font-bold ${oauthBanner.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-800"
            }`}
        >
          <div className="flex items-center gap-2">
            {oauthBanner.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertTriangle className="w-4 h-4 shrink-0" />}
            <span>{oauthBanner.text}</span>
          </div>
          <button type="button" onClick={() => setOauthBanner(null)} className="underline cursor-pointer">
            Dismiss
          </button>
        </div>
      )}

      {!ytQuery.loading && data?.configured === false && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center space-y-4">
          <YoutubeIcon className="w-12 h-12 text-red-500/40 mx-auto" />
          <h4 className="text-base font-black text-slate-800 dark:text-white">
            No YouTube Channel Linked to {activeAccount.name}
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
            Enter a channel <code className="bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">@handle</code> above, connect YouTube Studio OAuth (v2), or ask an Admin to save the channel under <strong>Admin Portal → Accounts</strong>.
          </p>
          {hasFullStudio && (
            <button
              type="button"
              onClick={handleConnectV2}
              disabled={connecting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold cursor-pointer shadow-sm"
            >
              <Link2 className="w-4 h-4" />
              <span>{connecting ? "Connecting..." : "Connect YouTube Studio (v2)"}</span>
            </button>
          )}
        </div>
      )}

      {ytQuery.loading && (
        <div className="flex items-center justify-center py-20 gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-red-500" />
          <span className="text-sm font-bold text-slate-500">Loading YouTube channel metrics...</span>
        </div>
      )}

      {!ytQuery.loading && ytQuery.error && (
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
              {v2Overview && (() => {
                const sub7 = v2Overview.weekly?.netSubscribers;
                const sub28 = v2Overview.totals?.netSubscribers;
                const subsNow = channel.subscribers;
                const pct = (net) => {
                  if (subsNow == null || net == null) return "";
                  const base = subsNow - net;
                  if (base <= 0) return "";
                  const val = (net / base) * 100;
                  return ` (${val > 0 ? "+" : ""}${val.toFixed(2)}%)`;
                };
                const signed = (n) => (n == null ? "—" : `${n > 0 ? "+" : ""}${fmtInt(n)}`);
                if (selectedWeek) {
                  return (
                    <p className="text-[11px] font-bold text-slate-500 mt-1.5">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        Week Net: {signed(sub28)}{pct(sub28)}
                      </span>
                    </p>
                  );
                }
                return (
                  <p className="text-[11px] font-bold text-slate-500 mt-1.5">
                    <span className="text-emerald-600 dark:text-emerald-400">7d: {signed(sub7)}{pct(sub7)}</span>
                    {" · "}
                    <span className="text-indigo-600 dark:text-indigo-400">28d: {signed(sub28)}{pct(sub28)}</span>
                  </p>
                );
              })()}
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
                {selectedWeek
                  ? `${recent?.videosAnalyzed || 0} uploads in week: ${fmtInt(recent?.recentViews)} views`
                  : `Last ${recent?.videosAnalyzed || 0} uploads: ${fmtInt(recent?.recentViews)} views`}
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

          {/* Graphical Charts Grid (Format Comparison + Top Uploads) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
              <div>
                <h4 className="text-sm font-black text-slate-900 dark:text-white">
                  Shorts vs Long-Form Avg Views
                </h4>
                <p className="text-xs text-slate-400 font-medium">
                  Average views per upload by format ({recent?.shortsCount || 0} Shorts vs {recent?.longCount || 0} Long)
                </p>
              </div>
              <div className="h-52 w-full min-w-0">
                <ResponsiveContainer width="100%" height={208}>
                  <BarChart data={formatCompareChart} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                    <XAxis dataKey="format" axisLine={false} tickLine={false} tick={{ fontSize: 11, fontWeight: 700, fill: "#64748b" }} />
                    <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: "#94a3b8" }} />
                    <Tooltip formatter={(val) => [fmtInt(val), "Avg Views"]} />
                    <Bar dataKey="avgViews" radius={[12, 12, 4, 4]} barSize={64}>
                      {formatCompareChart.map((entry, idx) => (
                        <Cell key={`fmt-${idx}`} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
              <div>
                <h4 className="text-sm font-black text-slate-900 dark:text-white">
                  Top Recent Uploads (Views Distribution)
                </h4>
                <p className="text-xs text-slate-400 font-medium">
                  Views across top 8 recent videos on {channel.title}
                </p>
              </div>
              <div className="h-52 w-full min-w-0">
                {topUploadBars.length > 0 ? (
                  <ResponsiveContainer width="100%" height={208}>
                    <BarChart data={topUploadBars} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                      <XAxis dataKey="name" axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: "#64748b" }} />
                      <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: "#94a3b8" }} />
                      <Tooltip formatter={(val) => [fmtInt(val), "Views"]} />
                      <Bar dataKey="views" radius={[8, 8, 2, 2]}>
                        {topUploadBars.map((entry, idx) => (
                          <Cell key={`up-${idx}`} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs font-bold text-slate-400">
                    No uploads available to graph.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recent Uploads Tabular & Card Explorer */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-black text-slate-900 dark:text-white">
                  Recent Uploads Performance ({filteredSortedVideos.length})
                </h4>
                <p className="text-xs text-slate-400 font-medium">
                  {selectedWeek
                    ? `Measured video-by-video stats published during ${selectedWeek.label}`
                    : `Measured video-by-video stats from last ${recent?.videosAnalyzed || 0} uploads`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  {[
                    { id: "all", label: "All" },
                    { id: "short", label: "Shorts" },
                    { id: "long", label: "Long" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setVideoFormatFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${videoFormatFilter === f.id
                          ? "bg-white dark:bg-slate-700 text-red-600 shadow-sm"
                          : "text-slate-500"
                        }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <select
                  value={videoSortBy}
                  onChange={(e) => setVideoSortBy(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                >
                  <option value="views">Sort: Views</option>
                  <option value="engagement">Sort: Eng. Rate</option>
                  <option value="likes">Sort: Likes</option>
                  <option value="date">Sort: Newest</option>
                  {hasVideoStats && <option value="shares">Sort: Shares</option>}
                  {hasVideoStats && <option value="reach">Sort: Reach</option>}
                </select>

                <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setVideoViewMode("table")}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${videoViewMode === "table"
                        ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-500"
                      }`}
                  >
                    Table
                  </button>
                  <button
                    type="button"
                    onClick={() => setVideoViewMode("cards")}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${videoViewMode === "cards"
                        ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm"
                        : "text-slate-500"
                      }`}
                  >
                    Cards
                  </button>
                </div>
              </div>
            </div>

            {videoViewMode === "table" ? (
              <div className="overflow-x-auto rounded-2xl border border-slate-100 dark:border-slate-800 max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 z-10 border-b border-slate-100 dark:border-slate-700 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-3 px-4">Video</th>
                      <th className="py-3 px-3">Format</th>
                      <th className="py-3 px-3 text-right">Duration</th>
                      <th className="py-3 px-3 text-right">Views</th>
                      <th className="py-3 px-3 text-right">Likes</th>
                      <th className="py-3 px-3 text-right">Comments</th>
                      <th className="py-3 px-3 text-right">Eng. Rate</th>
                      {hasVideoStats && <th className="py-3 px-3 text-right">Shares</th>}
                      {hasVideoStats && <th className="py-3 px-3 text-right" title="Thumbnail impressions (YouTube Studio)">Reach</th>}
                      <th className="py-3 px-4 text-right">Published</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredSortedVideos.map((v) => (
                      <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 max-w-xs">
                          <a href={v.url} target="_blank" rel="noreferrer" className="flex items-center gap-3 group">
                            {v.thumbnail && (
                              <img src={v.thumbnail} alt="" className="w-14 h-8 rounded-lg object-cover shrink-0 bg-slate-200" />
                            )}
                            <span className="font-bold text-slate-800 dark:text-slate-100 group-hover:text-red-600 line-clamp-2">
                              {v.title}
                            </span>
                          </a>
                        </td>
                        <td className="py-3 px-3">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${v.isShort ? "bg-rose-100 text-rose-700" : "bg-indigo-100 text-indigo-700"}`}>
                            {v.isShort ? "Short" : "Long"}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-slate-500">{fmtDuration(v.durationSeconds)}</td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">{fmtInt(v.views)}</td>
                        <td className="py-3 px-3 text-right font-mono text-rose-600">{fmtInt(v.likes)}</td>
                        <td className="py-3 px-3 text-right font-mono text-slate-600 dark:text-slate-300">{fmtInt(v.comments)}</td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-emerald-600">{v.engagementRate.toFixed(2)}%</td>
                        {hasVideoStats && <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-200">{fmtInt(v.shares)}</td>}
                        {hasVideoStats && <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-200">{fmtInt(v.impressions)}</td>}
                        <td className="py-3 px-4 text-right text-slate-400">
                          {v.publishedAt ? new Date(v.publishedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" }) : "—"}
                        </td>
                      </tr>
                    ))}
                    {filteredSortedVideos.length === 0 && (
                      <tr>
                        <td colSpan={hasVideoStats ? 10 : 8} className="py-8 text-center text-xs font-bold text-slate-400">
                          No uploads match the selected filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
                {hasVideoStats && (data.videoStats.error || data.videoStats.impressionsError) && (
                  <p className="px-4 py-2 text-[10px] text-rose-600">
                    {data.videoStats.error ? `Shares unavailable: ${data.videoStats.error}. ` : ""}
                    {data.videoStats.impressionsError ? `Reach unavailable: ${data.videoStats.impressionsError}` : ""}
                  </p>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredSortedVideos.map((v) => (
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
                {filteredSortedVideos.length === 0 && (
                  <p className="text-xs font-semibold text-slate-400 col-span-2 py-4 text-center">
                    No public uploads found for this filter.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* YouTube Analytics API v2 (Private Creator Insights) */}
          {!v2Connected && (
            <div className="bg-gradient-to-br from-slate-900 to-slate-800 text-white rounded-3xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-md">
              <div className="space-y-1">
                <span className="px-2.5 py-0.5 rounded-full bg-red-500/20 text-red-200 text-[10px] font-black uppercase tracking-wider">
                  YouTube Analytics API v2
                </span>
                <h4 className="text-base font-black tracking-tight">
                  Unlock Watch Time, Retention %, Traffic Sources &amp; Subscriber Gain/Loss
                </h4>
                <p className="text-xs text-slate-300 max-w-2xl">
                  Authorize the channel owner Google account once to display private Studio analytics alongside public metrics.
                </p>
              </div>
              {hasFullStudio && (
                <button
                  type="button"
                  onClick={handleConnectV2}
                  disabled={connecting}
                  className="px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-2 shrink-0 cursor-pointer shadow-lg"
                >
                  <Link2 className="w-4 h-4" />
                  <span>{connecting ? "Connecting..." : "Connect YouTube Studio (v2)"}</span>
                </button>
              )}
            </div>
          )}

          {v2Connected && v2?.error && (
            <div className="bg-amber-50 border border-amber-200 rounded-3xl p-5 flex items-start gap-3 text-xs text-amber-900">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-black">YouTube Analytics v2 Report Unavailable</p>
                <p className="mt-0.5 text-amber-800">{v2.error}</p>
              </div>
            </div>
          )}

          {v2Connected && v2Overview && (
            <div className="space-y-6 pt-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                    Studio Deep Analytics ({selectedWeek ? selectedWeek.label : `Last ${v2.window?.days || 28} Days`})
                  </h4>
                  <p className="text-xs text-slate-500 font-semibold">
                    Authenticated via YouTube Analytics API v2 ({v2.channelTitle}) · {v2.window?.startDate} → {v2.window?.endDate}
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-black uppercase w-fit">
                  Private Studio Data
                </span>
              </div>

              {/* 4 v2 Studio KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                    {selectedWeek ? "Week Watch Time" : "28d Watch Time"}
                  </p>
                  <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                    {v2Overview.totals.hoursWatched.toLocaleString()} hrs
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    {selectedWeek
                      ? `${fmtInt(v2Overview.totals.minutesWatched)} total minutes watched`
                      : `Last 7d: ${v2Overview.weekly.hoursWatched.toLocaleString()} hrs (${fmtInt(v2Overview.totals.minutesWatched)} min)`}
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Avg Duration &amp; Retention</p>
                  <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                    {fmtDuration(v2Overview.totals.avgViewDurationSec)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Avg view %: {v2Overview.totals.avgViewPercentage != null ? `${v2Overview.totals.avgViewPercentage}%` : "—"}
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                    {selectedWeek ? "Week Subscriber Funnel" : "28d Subscriber Funnel"}
                  </p>
                  <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                    {v2Overview.totals.netSubscribers >= 0 ? "+" : ""}{fmtInt(v2Overview.totals.netSubscribers)} net
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1">
                    +{fmtInt(v2Overview.totals.subsGained)} gained · -{fmtInt(v2Overview.totals.subsLost)} lost
                  </p>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                    {selectedWeek ? "Week Views & Shares" : "28d Views & Shares"}
                  </p>
                  <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                    {fmtInt(v2Overview.totals.views)}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5">
                    <Share2 className="w-3 h-3" /> {fmtInt(v2Overview.totals.shares)} shares
                    {!selectedWeek && v2Overview.weekly.viewsDeltaPct != null && (
                      <span className={v2Overview.weekly.viewsDeltaPct >= 0 ? "text-emerald-600 font-bold" : "text-rose-600 font-bold"}>
                        · 7d {v2Overview.weekly.viewsDeltaPct >= 0 ? "+" : ""}{v2Overview.weekly.viewsDeltaPct}%
                      </span>
                    )}
                  </p>
                </div>
              </div>

              {/* Daily Views / Watch Time / Net Subs Chart */}
              {v2Overview.dailySeries?.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h5 className="text-sm font-black text-slate-900 dark:text-white">
                      Daily Studio Trajectory ({selectedWeek ? selectedWeek.label : `Last ${v2.window?.days || 28} Days`})
                    </h5>
                    <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl w-fit">
                      {[
                        { id: "views", label: "Views" },
                        { id: "minutesWatched", label: "Watch Min" },
                        { id: "netSubscribers", label: "Net Subs" },
                      ].map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setV2ChartMetric(m.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${v2ChartMetric === m.id
                              ? "bg-white dark:bg-slate-700 text-red-600 shadow-sm"
                              : "text-slate-500"
                            }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="h-60 w-full min-w-0">
                    <ResponsiveContainer width="100%" height={240}>
                      <AreaChart data={v2Overview.dailySeries}>
                        <defs>
                          <linearGradient id="ytViewsGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#dc2626" stopOpacity={0.28} />
                            <stop offset="95%" stopColor="#dc2626" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis
                          dataKey="date"
                          tick={{ fontSize: 10, fill: "#64748b" }}
                          tickFormatter={(val) => String(val).slice(5)}
                        />
                        <YAxis tick={{ fontSize: 10, fill: "#64748b" }} width={40} />
                        <Tooltip />
                        <Area
                          type="monotone"
                          dataKey={v2ChartMetric}
                          stroke="#dc2626"
                          strokeWidth={2}
                          fill="url(#ytViewsGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}

              {/* Traffic Sources & Top Countries */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
                  <div className="flex items-center gap-2">
                    <Compass className="w-4 h-4 text-red-600" />
                    <h5 className="text-sm font-black text-slate-900 dark:text-white">Traffic Sources</h5>
                  </div>
                  <div className="space-y-3">
                    {(v2.trafficSources || []).map((t) => (
                      <div key={t.source} className="space-y-1">
                        <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-200">
                          <span>{t.label}</span>
                          <span>{fmtInt(t.views)} views ({t.sharePct}%)</span>
                        </div>
                        <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-red-600 rounded-full"
                            style={{ width: `${Math.min(100, t.sharePct)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                    {(!v2.trafficSources || v2.trafficSources.length === 0) && (
                      <p className="text-xs text-slate-400">No traffic source rows in this window.</p>
                    )}
                  </div>
                </div>

                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
                  <div className="flex items-center gap-2">
                    <Globe className="w-4 h-4 text-indigo-600" />
                    <h5 className="text-sm font-black text-slate-900 dark:text-white">Top Countries &amp; Demographics</h5>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {(v2.countries || []).map((c) => (
                      <div key={c.country} className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-700/60">
                        <p className="text-xs font-black text-slate-800 dark:text-white">{c.country}</p>
                        <p className="text-[11px] font-semibold text-slate-500">{fmtInt(c.views)} views · {fmtInt(c.minutesWatched)} min</p>
                      </div>
                    ))}
                  </div>
                  {v2.demographics?.length > 0 ? (
                    <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      {v2.demographics.slice(0, 6).map((d, idx) => (
                        <span key={`${d.ageGroup}-${d.gender}-${idx}`} className="px-2.5 py-1 rounded-xl bg-indigo-50 text-indigo-700 text-[11px] font-bold">
                          {d.gender === "female" ? "F" : d.gender === "male" ? "M" : d.gender} {d.ageGroup}: {d.viewerPercentage.toFixed(1)}%
                        </span>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 pt-1">
                      Age/gender breakdown appears automatically once the channel crosses YouTube privacy thresholds.
                    </p>
                  )}
                </div>
              </div>

              {/* Top Videos by Watch Time */}
              {v2.topVideosByWatchTime?.length > 0 && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
                  <h5 className="text-sm font-black text-slate-900 dark:text-white">
                    Top Videos by Watch Time (Last {v2.window?.days || 28} Days)
                  </h5>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 dark:border-slate-800 text-[10px] font-black text-slate-400 uppercase">
                          <th className="py-2 pr-4">Video</th>
                          <th className="py-2 px-3 text-right">Watch Time</th>
                          <th className="py-2 px-3 text-right">Views</th>
                          <th className="py-2 px-3 text-right">Avg Duration</th>
                          <th className="py-2 pl-3 text-right">Avg %</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                        {v2.topVideosByWatchTime.map((v) => (
                          <tr key={v.id}>
                            <td className="py-2.5 pr-4 font-bold text-slate-800 dark:text-slate-100">
                              <a href={v.url} target="_blank" rel="noreferrer" className="hover:text-red-600 line-clamp-1">
                                {v.title}
                              </a>
                            </td>
                            <td className="py-2.5 px-3 text-right font-bold text-slate-700 dark:text-slate-300">{fmtInt(v.minutesWatched)} min</td>
                            <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">{fmtInt(v.views)}</td>
                            <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">{fmtDuration(v.avgViewDurationSec)}</td>
                            <td className="py-2.5 pl-3 text-right font-bold text-emerald-700">{v.avgViewPercentage}%</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
          {data?.configured && <MonthlyBreakdownPanel items={youtubeMonthlyItems(allRecentVideos)} unit="videos" />}
          {!submittedChannel && (
            <HistoryPanel accountId={activeAccount.id} accountName={activeAccount.name} platform="youtube" />
          )}
        </>
      )}
    </div>
  );
}
