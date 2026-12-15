"use client";

import { useState, useMemo } from "react";
import {
  Users,
  Eye,
  Heart,
  MessageCircle,
  TrendingUp,
  RefreshCw,
  Loader2,
  AlertTriangle,
  Search,
  MapPin,
  Globe,
  Bookmark,
  Share2,
  ExternalLink,
  Hash,
  UserPlus,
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
import { useAccount } from "@/lib/AccountContext";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { DEEP_INSIGHTS_CACHE_TTL_MS, formatCacheAge } from "@/lib/meta-cache";
import { filterItemsByWeek } from "@/lib/week-filter";
import WeekCalendarFilter from "@/components/WeekCalendarFilter";
import {
  summarizePosts,
  rankPosts,
  weeklyInteractions,
  hashtagLift,
  bestPublishDay,
  interactionsOf,
  attachPostInsights,
} from "@/lib/post-metrics";
import { exportToXlsx } from "@/lib/export/excel-exporter";
import HistoryPanel from "@/components/HistoryPanel";
import FacebookPagePanel from "@/components/FacebookPagePanel";
import StoriesPanel from "@/components/StoriesPanel";
import MonthlyBreakdownPanel from "@/components/MonthlyBreakdownPanel";
import { instagramMonthlyItems } from "@/lib/monthly-breakdown";
import { buildInstagramSheets } from "@/lib/export/analytics-workbook";
import { firstMetricIssue } from "@/lib/meta/meta-errors";
import MetricIssueNote from "./MetricIssueNote";

function InstagramIcon(props) {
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
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}

const NO_POSTS = [];
const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString());
const fmtSigned = (n) => {
  if (n == null) return "—";
  const rounded = Math.round(n);
  return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString()}`;
};
const fmtPct = (n) => (n == null ? "—" : `${n > 0 ? "+" : ""}${n.toFixed(2)}%`);

const FORMAT_COLORS = {
  REEL: "#6366F1",
  CAROUSEL: "#EC4899",
  STATIC: "#F59E0B",
};

function classifyPostFormat(post) {
  const t = String(post?.contentType || post?.media_type || "").toUpperCase();
  if (t.includes("REEL") || t.includes("VIDEO")) return "REEL";
  if (t.includes("CAROUSEL")) return "CAROUSEL";
  return "STATIC";
}

export default function InstagramAnalytics() {
  const { activeAccount, accountsReady = true } = useAccount();
  const defaultHandle = (activeAccount.defaultUsername || "").replace(/^@/, "").trim();
  const [handleInput, setHandleInput] = useState("");
  const [submittedHandle, setSubmittedHandle] = useState("");
  const [followerWindow, setFollowerWindow] = useState("month"); // "week" | "month"
  const [weeksShown, setWeeksShown] = useState(4);
  const [formatFilter, setFormatFilter] = useState("all"); // "all" | "REEL" | "CAROUSEL" | "STATIC"
  const [sortBy, setSortBy] = useState("interactions"); // "interactions" | "likes" | "comments" | "engagement" | "date"
  const [viewMode, setViewMode] = useState("table"); // "table" | "cards"
  const [selectedWeek, setSelectedWeek] = useState(null);

  // Clear a looked-up handle when the account changes. Adjusting state during
  // render (not in an effect) avoids an extra render with the old handle.
  const [handleAccountId, setHandleAccountId] = useState(activeAccount.id);
  if (handleAccountId !== activeAccount.id) {
    setHandleAccountId(activeAccount.id);
    setHandleInput("");
    setSubmittedHandle("");
  }

  const isCustomHandle = Boolean(
    submittedHandle && submittedHandle.replace(/^@/, "").trim().toLowerCase() !== defaultHandle.toLowerCase()
  );

  const overviewCacheKey = selectedWeek
    ? `overview:${selectedWeek.startDate}:${selectedWeek.endDate}`
    : "overview";

  const overviewQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: overviewCacheKey,
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    enabled: accountsReady && !isCustomHandle,
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId: activeAccount.id });
      if (selectedWeek?.startDate && selectedWeek?.endDate) {
        params.set("startDate", selectedWeek.startDate);
        params.set("endDate", selectedWeek.endDate);
      }
      if (force) params.set("refresh", "true");
      const res = await fetch(`/api/meta/insights/overview?${params.toString()}`, { signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `Overview failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d && d.ok !== false && d.connected),
  });

  const targetHandle = (
    submittedHandle ||
    (overviewQuery.data?.connected ? overviewQuery.data.username : "") ||
    defaultHandle
  )
    .replace(/^@/, "")
    .trim();

  const scrapeQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: `scrape:${targetHandle || "default"}`,
    enabled: accountsReady && Boolean(targetHandle),
    fetcher: async (force, signal) => {
      const res = await fetch("/api/meta/instagram/scrape", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: targetHandle,
          accountId: activeAccount.id,
          forceRefresh: Boolean(force),
        }),
        signal,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d && d.ok !== false && !d.needsManualInput),
  });

  // Per-post views / reach / saves / shares — only Meta insights for the account's own posts.
  const postInsightsQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: "post_insights",
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    enabled: accountsReady && !isCustomHandle,
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId: activeAccount.id });
      if (force) params.set("refresh", "true");
      const res = await fetch(`/api/meta/insights/posts?${params.toString()}`, { signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `Post insights failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d?.ok && Array.isArray(d.posts) && d.posts.length),
  });

  // Stories are saved while live (Meta keeps them 24h); this also captures any live now.
  const storiesQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: `stories${selectedWeek ? `:${selectedWeek.startDate}:${selectedWeek.endDate}` : ""}`,
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    enabled: accountsReady && !isCustomHandle,
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId: activeAccount.id });
      if (selectedWeek?.startDate && selectedWeek?.endDate) {
        params.set("startDate", selectedWeek.startDate);
        params.set("endDate", selectedWeek.endDate);
      }
      if (force) params.set("refresh", "true");
      const res = await fetch(`/api/meta/insights/stories?${params.toString()}`, { signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `Stories failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d?.ok),
  });

  const overview = !isCustomHandle && overviewQuery.data?.connected ? overviewQuery.data : null;
  const liveData = scrapeQuery.data;
  const liveProfile = liveData && !liveData.needsManualInput ? liveData.profile : null;
  const scrapedPosts = liveData?.posts?.length ? liveData.posts : NO_POSTS;
  const insightPosts = isCustomHandle ? null : postInsightsQuery.data?.posts;
  const allPosts = useMemo(
    () => (insightPosts ? attachPostInsights(scrapedPosts, insightPosts) : scrapedPosts),
    [scrapedPosts, insightPosts]
  );
  const posts = useMemo(
    () =>
      selectedWeek
        ? filterItemsByWeek(allPosts, selectedWeek.startDate, selectedWeek.endDate, (p) => p?.timestamp)
        : allPosts,
    [allPosts, selectedWeek]
  );
  const followers = overview?.followers ?? liveProfile?.followers ?? null;
  const displayHandle = overview?.username || liveProfile?.username || targetHandle;
  const fg = overview?.followerGrowth || null;
  const selWeekOverview = selectedWeek ? overview?.selectedWeek || null : null;
  const weekMetrics = overview?.windows?.week || {};
  const monthMetrics = overview?.windows?.month || {};
  const activeMetrics = selectedWeek ? selWeekOverview || weekMetrics : monthMetrics;
  // Why a measured card is empty (Meta's reason + fix). Custom handles have no account insights by design.
  const metricIssue = (metrics) =>
    isCustomHandle || overviewQuery.loading
      ? null
      : firstMetricIssue(overviewQuery.data, metrics) || (overviewQuery.error ? { message: overviewQuery.error } : null);

  const followerChartData = useMemo(() => {
    if (selectedWeek) {
      return selWeekOverview?.dailyFollowers || [];
    }
    const series = fg?.series || [];
    return followerWindow === "week" ? series.slice(-7) : series;
  }, [fg?.series, followerWindow, selectedWeek, selWeekOverview]);

  const summary = useMemo(() => summarizePosts(posts, followers), [posts, followers]);
  const rankedPosts = useMemo(() => rankPosts(posts), [posts]);
  const weekly = useMemo(() => weeklyInteractions(posts, weeksShown), [posts, weeksShown]);
  const tagLift = useMemo(() => hashtagLift(posts).slice(0, 6), [posts]);
  const bestDay = useMemo(() => bestPublishDay(posts), [posts]);

  const formatChartData = useMemo(
    () =>
      (summary.byFormat || []).map((f) => ({
        name: f.label,
        avgInteractions: Math.round(f.avgInteractions || 0),
        posts: f.count || 0,
        color: FORMAT_COLORS[f.key] || "#6366F1",
      })),
    [summary.byFormat]
  );

  const filteredSortedPosts = useMemo(() => {
    const filtered = rankedPosts.filter((p) => {
      if (formatFilter === "all") return true;
      return classifyPostFormat(p) === formatFilter;
    });
    return [...filtered].sort((a, b) => {
      if (["views", "reach", "saves", "shares"].includes(sortBy)) return (b[sortBy] ?? -1) - (a[sortBy] ?? -1);
      if (sortBy === "likes") return (b.likes || 0) - (a.likes || 0);
      if (sortBy === "comments") return (b.comments || 0) - (a.comments || 0);
      if (sortBy === "engagement") {
        const ea = followers ? interactionsOf(a) / followers : 0;
        const eb = followers ? interactionsOf(b) / followers : 0;
        return eb - ea;
      }
      if (sortBy === "date") {
        return String(b.timestamp || "").localeCompare(String(a.timestamp || ""));
      }
      return interactionsOf(b) - interactionsOf(a);
    });
  }, [rankedPosts, formatFilter, sortBy, followers]);

  const handleLookup = (e) => {
    e.preventDefault();
    setSubmittedHandle(handleInput.replace(/^@/, "").trim());
  };

  const refreshAll = () => {
    if (!isCustomHandle) {
      overviewQuery.refresh();
      postInsightsQuery.refresh();
      storiesQuery.refresh();
    }
    if (targetHandle) scrapeQuery.refresh();
  };

  const isRefreshing = overviewQuery.refreshing || scrapeQuery.refreshing;
  const isLoading = scrapeQuery.loading && overviewQuery.loading;
  const lastSyncedAt = scrapeQuery.fetchedAt || overviewQuery.fetchedAt;
  const canExport = Boolean(overview || posts.length);
  const hasPostInsights = allPosts.some((p) => p.views != null || p.reach != null || p.saves != null || p.shares != null);

  const handleExport = () => {
    exportToXlsx(
      `${isCustomHandle ? displayHandle : activeAccount.id}_instagram_analysis`,
      buildInstagramSheets({
        accountName: isCustomHandle ? `@${displayHandle}` : activeAccount.name,
        handle: displayHandle,
        overview,
        posts,
        followers,
        stories: isCustomHandle ? null : storiesQuery.data?.stories || [],
        allPosts,
      })
    );
  };

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-8 animate-fade-in">
      {/* Header + Handle Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-amber-500 via-pink-500 to-purple-600 text-white flex items-center justify-center shadow-md shadow-pink-200 dark:shadow-none">
            <InstagramIcon className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              Instagram Analytics
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
              {activeAccount.name} · @{displayHandle || "unconfigured"} · Measured Meta Graph &amp; post performance
            </p>
          </div>
        </div>

        <form onSubmit={handleLookup} className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder={defaultHandle ? `@${defaultHandle}` : "@instagram_handle"}
              className="pl-8 pr-3 py-2 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-800 dark:text-slate-100 w-52 outline-none focus:border-pink-500"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-pink-600 to-indigo-600 hover:opacity-95 text-white text-xs font-bold transition-all cursor-pointer"
          >
            Load
          </button>
          {submittedHandle && (
            <button
              type="button"
              onClick={() => {
                setHandleInput("");
                setSubmittedHandle("");
              }}
              className="px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-pointer"
            >
              Reset
            </button>
          )}
          <button
            type="button"
            onClick={refreshAll}
            disabled={isRefreshing}
            title={lastSyncedAt ? `Synced ${formatCacheAge(lastSyncedAt)}` : "Sync"}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
            <span>{isRefreshing ? "Syncing" : lastSyncedAt ? formatCacheAge(lastSyncedAt) : "Sync"}</span>
          </button>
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
        </form>
      </div>

      {targetHandle && (
        <WeekCalendarFilter
          selectedWeek={selectedWeek}
          onChange={setSelectedWeek}
          accent="pink"
        />
      )}

      {!targetHandle && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-12 text-center space-y-3">
          <InstagramIcon className="w-12 h-12 text-pink-500/40 mx-auto" />
          <h4 className="text-base font-black text-slate-800 dark:text-white">
            No Instagram Handle Linked to {activeAccount.name}
          </h4>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Enter a handle above or connect the brand&apos;s Meta credentials under <strong>Admin Portal → Dynamic Accounts &amp; Meta Setup</strong>.
          </p>
        </div>
      )}

      {targetHandle && isLoading && (
        <div className="flex items-center justify-center py-20 gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-pink-600" />
          <span className="text-sm font-bold text-slate-500">Loading Instagram metrics...</span>
        </div>
      )}

      {targetHandle && !isLoading && (scrapeQuery.error || (liveData?.needsManualInput && liveData?.reason)) && !allPosts.length && (
        <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-3xl p-5 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-sm font-black text-amber-900 dark:text-amber-200">
                {overview ? "Recent posts feed did not load" : "Unable to load Instagram Analytics"}
              </p>
              <p className="text-xs text-amber-700 dark:text-amber-300">
                {scrapeQuery.error || liveData?.reason}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={refreshAll}
            disabled={isRefreshing}
            className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer shrink-0 disabled:opacity-50"
          >
            Retry
          </button>
        </div>
      )}

      {targetHandle && (overview || allPosts.length > 0 || followers != null) && (
        <>
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 flex items-center justify-center">
                  <UserPlus className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Followers &amp; Growth</p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(followers)}</p>
              {selectedWeek ? (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold mt-1.5">
                  {selWeekOverview?.followerWindowAvailable ? (
                    <span className="text-emerald-600 dark:text-emerald-400">
                      Week Net: {fmtSigned(selWeekOverview.followerNetGrowth)}
                      {selWeekOverview.followerGrowthPct != null ? ` (${fmtPct(selWeekOverview.followerGrowthPct)})` : ""}
                    </span>
                  ) : (
                    <span className="text-slate-400 font-medium">
                      Daily follower net unavailable &gt;30d
                    </span>
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-bold mt-1.5">
                  <span className="text-emerald-600 dark:text-emerald-400">
                    7d: {fmtSigned(fg?.weeklyGrowth)}{fg?.weeklyGrowthPct != null ? ` (${fmtPct(fg.weeklyGrowthPct)})` : ""}
                  </span>
                  <span className="text-slate-300 dark:text-slate-600">·</span>
                  <span className="text-indigo-600 dark:text-indigo-400">
                    28d: {fmtSigned(fg?.monthlyGrowth)}{fg?.monthlyGrowthPct != null ? ` (${fmtPct(fg.monthlyGrowthPct)})` : ""}
                  </span>
                </div>
              )}
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-purple-50 dark:bg-purple-950/50 text-purple-600 flex items-center justify-center">
                  <Eye className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                {selectedWeek ? `Views & Reach (${selectedWeek.label})` : "Views & Reach (28d)"}
              </p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(activeMetrics?.views)}</p>
              <p className="text-[11px] text-slate-500 mt-1">
                {selectedWeek
                  ? `Reach: ${fmtInt(activeMetrics?.reach)} · Engaged: ${fmtInt(activeMetrics?.accountsEngaged)}`
                  : `7d Views: ${fmtInt(weekMetrics.views)} · 28d Reach: ${fmtInt(monthMetrics.reach)}`}
              </p>
              <MetricIssueNote issue={metricIssue(["views", "reach"])} />
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-pink-50 dark:bg-pink-950/50 text-pink-600 flex items-center justify-center">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                {selectedWeek ? "Week Engagement Rate" : "Engagement Rate"}
              </p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">
                {summary.engagementRate != null ? `${summary.engagementRate.toFixed(2)}%` : "—"}
              </p>
              <p className="text-[11px] text-slate-500 mt-1">
                {fmtInt(summary.totalLikes)} likes · {fmtInt(summary.totalComments)} comments
                {selectedWeek ? ` · ${summary.postCount} posts` : ""}
              </p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 flex items-center justify-center">
                  <Bookmark className="w-5 h-5" />
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black uppercase">Measured</span>
              </div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
                {selectedWeek ? `High-Intent (${selectedWeek.label})` : "High-Intent Actions (28d)"}
              </p>
              <p className="text-2xl font-black text-slate-900 dark:text-white mt-1">{fmtInt(activeMetrics?.profileViews)}</p>
              <p className="text-[11px] text-slate-500 mt-1">
                Saves: {fmtInt(activeMetrics?.saves)} · Shares: {fmtInt(activeMetrics?.shares)}
              </p>
              <MetricIssueNote issue={metricIssue(["profile_views", "saves", "shares"])} />
            </div>
          </div>

          {/* Row 1 Graphical Grid: Follower Trajectory + Format Mix */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black text-slate-900 dark:text-white">
                    Follower Growth Trajectory
                  </h4>
                  <p className="text-xs text-slate-400 font-medium">
                    {selectedWeek
                      ? `Daily measured follower count (${selectedWeek.label})`
                      : `Daily measured follower count (${followerWindow === "week" ? "7 days" : "28 days"})`}
                  </p>
                </div>
                {selectedWeek ? (
                  <span className="px-2.5 py-1 rounded-xl bg-pink-50 dark:bg-pink-950/40 text-pink-600 dark:text-pink-300 text-[11px] font-bold">
                    {selectedWeek.label}
                  </span>
                ) : (
                  <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                    {[
                      { id: "week", label: "Weekly (7D)" },
                      { id: "month", label: "Monthly (28D)" },
                    ].map((w) => (
                      <button
                        key={w.id}
                        type="button"
                        onClick={() => setFollowerWindow(w.id)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                          followerWindow === w.id ? "bg-white dark:bg-slate-700 text-pink-600 shadow-sm" : "text-slate-500"
                        }`}
                      >
                        {w.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="h-56 w-full min-w-0 relative">
                {followerChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs font-bold text-slate-400 text-center px-4">
                    {selectedWeek && overview
                      ? "Daily follower breakdown unavailable for weeks outside Meta's 30-day rolling series."
                      : "Connect Meta Graph API to unlock daily follower trajectory."}
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height={224}>
                    <AreaChart data={followerChartData} margin={{ top: 10, right: 10, left: -12, bottom: 0 }}>
                      <defs>
                        <linearGradient id="igFollowGrad" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#EC4899" stopOpacity={0.32} />
                          <stop offset="95%" stopColor="#EC4899" stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                      <YAxis domain={["auto", "auto"]} tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                      <Tooltip />
                      <Area type="monotone" dataKey="followers" stroke="#EC4899" strokeWidth={2.5} fill="url(#igFollowGrad)" />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>

              {selectedWeek ? (
                <div className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-center">
                  <div>
                    <p className="text-[10px] font-black text-slate-400 uppercase">Week Start</p>
                    <p className="text-sm font-black text-slate-800 dark:text-slate-100 mt-0.5">
                      {fmtInt(selWeekOverview?.followerStart)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-slate-400 uppercase">Week Net Growth</p>
                    <p className="text-sm font-black text-emerald-600 mt-0.5">
                      {fmtSigned(selWeekOverview?.followerNetGrowth)}
                      {selWeekOverview?.followerGrowthPct != null ? ` (${fmtPct(selWeekOverview.followerGrowthPct)})` : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-slate-400 uppercase">Week End</p>
                    <p className="text-sm font-black text-pink-600 mt-0.5">
                      {fmtInt(selWeekOverview?.followerEnd)}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-center">
                  <div>
                    <p className="text-[10px] font-black text-slate-400 uppercase">{followerWindow === "week" ? "7d Start" : "28d Start"}</p>
                    <p className="text-sm font-black text-slate-800 dark:text-slate-100 mt-0.5">
                      {fmtInt(followerWindow === "week" ? fg?.weeklyStartFollowers : fg?.monthlyStartFollowers)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-slate-400 uppercase">7d Growth</p>
                    <p className="text-sm font-black text-emerald-600 mt-0.5">
                      {fmtSigned(fg?.weeklyGrowth)}{fg?.weeklyGrowthPct != null ? ` (${fmtPct(fg.weeklyGrowthPct)})` : ""}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-black text-slate-400 uppercase">28d Growth</p>
                    <p className="text-sm font-black text-pink-600 mt-0.5">
                      {fmtSigned(fg?.monthlyGrowth)}{fg?.monthlyGrowthPct != null ? ` (${fmtPct(fg.monthlyGrowthPct)})` : ""}
                    </p>
                  </div>
                </div>
              )}
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
              <div>
                <h4 className="text-sm font-black text-slate-900 dark:text-white">
                  Format Performance (Avg Interactions)
                </h4>
                <p className="text-xs text-slate-400 font-medium">
                  Reels vs Carousels vs Static posts across {summary.postCount} recent posts
                </p>
              </div>
              <div className="h-56 w-full min-w-0">
                {formatChartData.length > 0 ? (
                  <ResponsiveContainer width="100%" height={224}>
                    <BarChart data={formatChartData} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fontWeight: 700, fill: "#64748b" }} axisLine={false} tickLine={false} />
                      <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                      <Tooltip formatter={(val) => [fmtInt(val), "Avg Interactions"]} />
                      <Bar dataKey="avgInteractions" radius={[12, 12, 4, 4]} barSize={56}>
                        {formatChartData.map((entry, idx) => (
                          <Cell key={`ig-fmt-${idx}`} fill={entry.color} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                ) : (
                  <div className="h-full flex items-center justify-center text-xs font-bold text-slate-400">
                    No post format metrics available yet.
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                {summary.byFormat.map((f) => (
                  <span key={f.key} className="px-2.5 py-1 rounded-xl bg-slate-50 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
                    {f.label}: {f.count} ({fmtInt(f.avgInteractions)} avg)
                  </span>
                ))}
              </div>
            </div>
          </div>

          {/* Row 2 Graphical Grid: Weekly Interactions & Audience/Hashtags */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-black text-slate-900 dark:text-white">
                    Interactions by Publish Week
                  </h4>
                  <p className="text-xs text-slate-400 font-medium">
                    Likes + comments by post format (UTC weeks)
                  </p>
                </div>
                <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  {[4, 12].map((w) => (
                    <button
                      key={w}
                      type="button"
                      onClick={() => setWeeksShown(w)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        weeksShown === w ? "bg-white dark:bg-slate-700 text-indigo-600 shadow-sm" : "text-slate-500"
                      }`}
                    >
                      Last {w}W
                    </button>
                  ))}
                </div>
              </div>
              <div className="h-56 w-full min-w-0">
                <ResponsiveContainer width="100%" height={224}>
                  <AreaChart data={weekly} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                    <defs>
                      <linearGradient id="igReelsGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#6366F1" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#6366F1" stopOpacity={0.0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis dataKey="label" tick={{ fontSize: 10, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} axisLine={false} tickLine={false} />
                    <Tooltip />
                    <Area type="monotone" dataKey="reels" stroke="#6366F1" strokeWidth={2} fill="url(#igReelsGrad)" />
                    <Area type="monotone" dataKey="carousels" stroke="#EC4899" strokeWidth={2} fillOpacity={0} />
                    <Area type="monotone" dataKey="static" stroke="#F59E0B" strokeWidth={2} fillOpacity={0} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-900 dark:text-white flex items-center gap-2">
                  <Globe className="w-4 h-4 text-pink-600" />
                  Audience &amp; Hashtag Signals
                </h4>
                {bestDay && (
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-black">
                    Best Day: {bestDay.day}
                  </span>
                )}
              </div>

              {overview?.demographics?.topCities?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> Top Cities
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {overview.demographics.topCities.slice(0, 4).map((c) => (
                      <div key={c.name} className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-700 dark:text-slate-200 truncate">{c.name}</span>
                        <span className="font-mono font-black text-indigo-600">{fmtInt(c.count)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {overview?.demographics?.topAgeGender?.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {overview.demographics.topAgeGender.slice(0, 5).map((seg) => (
                    <span key={seg.name} className="px-2.5 py-1 rounded-xl bg-purple-50 text-purple-700 text-[11px] font-bold">
                      {seg.name.replace(".", " · ")}: {fmtInt(seg.count)}
                    </span>
                  ))}
                </div>
              )}

              {tagLift.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <p className="text-[10px] font-black text-slate-400 uppercase flex items-center gap-1">
                    <Hash className="w-3 h-3" /> Top Lifting Hashtags
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {tagLift.map((t) => (
                      <span key={t.tag} className="px-2.5 py-1 rounded-xl bg-indigo-50 text-indigo-700 text-[11px] font-bold">
                        {t.tag} ({t.lift.toFixed(1)}x · {t.posts} posts)
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Tabular + Card Post Explorer */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h4 className="text-base font-black text-slate-900 dark:text-white">
                  Recent Instagram Posts Performance ({filteredSortedPosts.length})
                </h4>
                <p className="text-xs text-slate-400 font-medium">
                  Measured post-by-post engagement metrics for @{displayHandle}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  {[
                    { id: "all", label: "All" },
                    { id: "REEL", label: "Reels" },
                    { id: "CAROUSEL", label: "Carousels" },
                    { id: "STATIC", label: "Static" },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFormatFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${
                        formatFilter === f.id ? "bg-white dark:bg-slate-700 text-pink-600 shadow-sm" : "text-slate-500"
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 outline-none cursor-pointer"
                >
                  <option value="interactions">Sort: Interactions</option>
                  <option value="likes">Sort: Likes</option>
                  <option value="comments">Sort: Comments</option>
                  <option value="engagement">Sort: Eng. Rate</option>
                  <option value="date">Sort: Newest</option>
                  {hasPostInsights && (
                    <>
                      <option value="views">Sort: Views</option>
                      <option value="reach">Sort: Reach</option>
                      <option value="saves">Sort: Saves</option>
                      <option value="shares">Sort: Shares</option>
                    </>
                  )}
                </select>

                <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                  {["table", "cards"].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setViewMode(m)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold capitalize cursor-pointer ${
                        viewMode === m ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm" : "text-slate-500"
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {viewMode === "table" ? (
              <div className="overflow-x-auto rounded-2xl border border-slate-100 dark:border-slate-800 max-h-96 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 z-10 border-b border-slate-100 dark:border-slate-700 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-3 px-4">Post</th>
                      <th className="py-3 px-3">Format</th>
                      <th className="py-3 px-3 text-right">Likes</th>
                      <th className="py-3 px-3 text-right">Comments</th>
                      <th className="py-3 px-3 text-right">Interactions</th>
                      <th className="py-3 px-3 text-right">Eng. Rate</th>
                      {hasPostInsights && (
                        <>
                          <th className="py-3 px-3 text-right">Views</th>
                          <th className="py-3 px-3 text-right">Reach</th>
                          <th className="py-3 px-3 text-right">Shares</th>
                          <th className="py-3 px-3 text-right">Saves</th>
                        </>
                      )}
                      <th className="py-3 px-4 text-right">Published</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filteredSortedPosts.map((post, idx) => {
                      const fmt = classifyPostFormat(post);
                      const inter = interactionsOf(post);
                      const eng = followers ? ((inter / followers) * 100).toFixed(2) : null;
                      return (
                        <tr key={post.id || idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 max-w-xs">
                            <div className="flex items-center gap-3">
                              {post.thumbnail && (
                                <img src={post.thumbnail} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0 bg-slate-200" />
                              )}
                              <div className="min-w-0">
                                <p className="font-bold text-slate-800 dark:text-slate-100 line-clamp-2">
                                  {post.caption || "(no caption)"}
                                </p>
                                {post.permalink && (
                                  <a href={post.permalink} target="_blank" rel="noreferrer" className="text-[10px] font-bold text-pink-600 inline-flex items-center gap-1 hover:underline">
                                    Open <ExternalLink className="w-2.5 h-2.5" />
                                  </a>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3">
                            <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-black uppercase">
                              {fmt}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-rose-600">{fmtInt(post.likes)}</td>
                          <td className="py-3 px-3 text-right font-mono text-slate-600 dark:text-slate-300">{fmtInt(post.comments)}</td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">{fmtInt(inter)}</td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-emerald-600">{eng != null ? `${eng}%` : "—"}</td>
                          {hasPostInsights && (
                            <>
                              <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-200">{fmtInt(post.views)}</td>
                              <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-200">{fmtInt(post.reach)}</td>
                              <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-200">{fmtInt(post.shares)}</td>
                              <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-200">{fmtInt(post.saves)}</td>
                            </>
                          )}
                          <td className="py-3 px-4 text-right text-slate-400">
                            {post.timestamp ? new Date(post.timestamp).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "2-digit" }) : "—"}
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSortedPosts.length === 0 && (
                      <tr>
                        <td colSpan={hasPostInsights ? 11 : 7} className="py-8 text-center text-xs font-bold text-slate-400">
                          No Instagram posts match this filter.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredSortedPosts.map((post, idx) => (
                  <div
                    key={post.id || idx}
                    className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60 flex flex-col justify-between gap-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-black uppercase">
                        {post.contentType || classifyPostFormat(post)}
                      </span>
                      <span className="text-[11px] font-bold text-emerald-600">
                        {followers ? `${((interactionsOf(post) / followers) * 100).toFixed(2)}%` : "—"}
                      </span>
                    </div>
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 line-clamp-2">
                      {post.caption || "(no caption)"}
                    </p>
                    <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 pt-1">
                      <div className="flex items-center gap-3">
                        <span className="flex items-center gap-1 text-rose-600"><Heart className="w-3 h-3" /> {fmtInt(post.likes)}</span>
                        <span className="flex items-center gap-1"><MessageCircle className="w-3 h-3" /> {fmtInt(post.comments)}</span>
                      </div>
                      {post.permalink && (
                        <a href={post.permalink} target="_blank" rel="noreferrer" className="text-pink-600 hover:underline inline-flex items-center gap-1">
                          Open <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <MonthlyBreakdownPanel items={instagramMonthlyItems(allPosts)} unit="posts" />
          {!isCustomHandle && (
            <StoriesPanel
              data={storiesQuery.data}
              loading={storiesQuery.loading}
              error={storiesQuery.error}
              weekLabel={selectedWeek?.label || null}
            />
          )}
          {!isCustomHandle && (
            <FacebookPagePanel accountId={activeAccount.id} accountName={activeAccount.name} />
          )}
          {!isCustomHandle && (
            <HistoryPanel accountId={activeAccount.id} accountName={activeAccount.name} platform="instagram" />
          )}
        </>
      )}
    </div>
  );
}
