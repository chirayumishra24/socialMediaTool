"use client";

import { useMemo, useState } from "react";
import {
  MoreHorizontal,
  ChevronDown,
  Zap,
  Bookmark,
  Calendar,
  Sparkles,
  Trash2,
  FileText,
  Clock,
  TrendingUp,
  Target,
  Users,
  Eye,
  Heart,
  MessageCircle,
  Share2,
  ArrowUpRight,
  ArrowRight,
  BarChart3,
  Layers,
  Film,
  Hash,
  Activity,
  Flame,
  CheckCircle2,
  RefreshCw,
  MapPin,
  Globe,
  UserPlus,
} from "lucide-react";
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
} from "recharts";
import { summarizePosts, rankPosts, weeklyInteractions, hashtagLift, bestPublishDay, interactionsOf } from "@/lib/post-metrics";
import { useAccount } from "@/lib/AccountContext";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { DEEP_INSIGHTS_CACHE_TTL_MS, formatCacheAge } from "@/lib/meta-cache";
import {
  useContentHistory,
  useSavedStrategies,
  deleteStrategy,
} from "@/lib/storage";

// Hashtag card colours — literal strings so Tailwind v4 generates them.
const TAG_COLORS = [
  "text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800",
  "text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950/40 border-purple-200 dark:border-purple-800",
  "text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800",
  "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800",
  "text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800",
  "text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800",
];

const NO_POSTS = [];
const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString());
const fmtSigned = (n) => {
  if (n == null) return "—";
  const rounded = Math.round(n);
  return `${rounded > 0 ? "+" : ""}${rounded.toLocaleString()}`;
};
const fmtPct = (n) => {
  if (n == null) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
};

function MeasuredChip() {
  return (
    <span
      className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 text-[10px] font-black uppercase tracking-wider"
      title="Computed from your posts' measured likes and comments"
    >
      Measured
    </span>
  );
}

export default function Dashboard({ onNavigate, onStartResearch, onGoToStudio }) {
  const { activeAccount } = useAccount();

  const [weeksShown, setWeeksShown] = useState(4);
  const [followerWindow, setFollowerWindow] = useState("month"); // "week" | "month"
  const [crossMetricView, setCrossMetricView] = useState("audience"); // "audience" | "views" | "engagement"
  const [postsViewMode, setPostsViewMode] = useState("cards"); // "cards" | "table"

  const statusQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: "status",
    fetcher: async (_force, signal) => {
      const res = await fetch(`/api/meta/status?accountId=${activeAccount.id}`, { signal });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok === false) throw new Error(data?.error || `Status failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d && d.ok !== false),
  });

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

  const overviewQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: "overview",
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    fetcher: async (force, signal) => {
      const qs = force ? "&refresh=true" : "";
      const res = await fetch(`/api/meta/insights/overview?accountId=${activeAccount.id}${qs}`, { signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `Overview failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d && d.ok !== false && d.connected),
  });

  const ytQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: `yt_v2:${activeAccount.youtubeChannel || "oauth"}`,
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId: activeAccount.id });
      if (force) params.set("refresh", "true");
      const res = await fetch(`/api/youtube/analytics?${params.toString()}`, { signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || `YouTube fetch failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d && d.ok && d.configured && d.channel?.id),
  });

  const metaStatus = statusQuery.data;
  const statusIsCurrent = Boolean(metaStatus);
  const liveData = liveQuery.data;
  const liveLoading = liveQuery.loading;
  const overview = overviewQuery.data?.connected ? overviewQuery.data : null;
  const posts = liveData?.posts?.length ? liveData.posts : NO_POSTS;
  const followers = overview?.followers ?? liveData?.profile?.followers ?? null;
  const handle = overview?.username || liveData?.profile?.username || activeAccount.defaultUsername;
  const fg = overview?.followerGrowth || null;
  const weekMetrics = overview?.windows?.week || {};
  const monthMetrics = overview?.windows?.month || {};
  const followerSeriesAll = fg?.series || [];
  const followerChartData = useMemo(
    () => (followerWindow === "week" ? followerSeriesAll.slice(-7) : followerSeriesAll),
    [followerSeriesAll, followerWindow]
  );
  const isRefreshingAny = liveQuery.refreshing || overviewQuery.refreshing || ytQuery.refreshing;
  const lastSyncedAt = liveQuery.fetchedAt || overviewQuery.fetchedAt || ytQuery.fetchedAt;

  // YouTube derived values (v3 public + optional v2 Studio reports)
  const ytData = ytQuery.data?.configured ? ytQuery.data : null;
  const ytChannel = ytData?.channel || null;
  const ytRecent = ytData?.recentSummary || null;
  const ytV2 = ytData?.v2?.connected ? ytData.v2 : null;
  const ytV2Totals = ytV2?.overview?.totals || null;
  const ytV2Weekly = ytV2?.overview?.weekly || null;

  // Combined cross-channel totals (only using measured numbers)
  const combinedAudience = (followers || 0) + (ytChannel?.subscribers || 0);
  const igAudiencePct = combinedAudience > 0 && followers != null ? Math.round((followers / combinedAudience) * 100) : 0;
  const ytAudiencePct = combinedAudience > 0 && ytChannel?.subscribers != null ? 100 - igAudiencePct : 0;

  // Everything below is derived from measured likes, comments, formats,
  // timestamps and hashtags (src/lib/post-metrics.js) — no padding, no samples.
  const summary = useMemo(() => summarizePosts(posts, followers), [posts, followers]);
  const rankedPosts = useMemo(() => rankPosts(posts), [posts]);
  const topPosts = useMemo(() => rankedPosts.slice(0, 4), [rankedPosts]);
  const weekly = useMemo(() => weeklyInteractions(posts, weeksShown), [posts, weeksShown]);
  const tagLift = useMemo(() => hashtagLift(posts), [posts]);
  const bestDay = useMemo(() => bestPublishDay(posts), [posts]);

  const crossChartData = useMemo(() => {
    if (crossMetricView === "views") {
      return [
        {
          channel: "Instagram (28d)",
          value: monthMetrics.views ?? 0,
          color: "#6366F1",
        },
        {
          channel: ytV2Totals ? "YouTube (28d)" : "YouTube (Recent)",
          value: ytV2Totals?.views ?? ytRecent?.recentViews ?? 0,
          color: "#DC2626",
        },
      ];
    }
    if (crossMetricView === "engagement") {
      return [
        {
          channel: "IG Eng. Rate (%)",
          value: summary.engagementRate != null ? Number(summary.engagementRate.toFixed(2)) : 0,
          color: "#EC4899",
        },
        {
          channel: "YT Eng. Rate (%)",
          value: ytRecent?.engagementRate != null ? Number(ytRecent.engagementRate.toFixed(2)) : 0,
          color: "#DC2626",
        },
      ];
    }
    return [
      {
        channel: "Instagram Followers",
        value: followers ?? 0,
        color: "#6366F1",
      },
      {
        channel: "YouTube Subscribers",
        value: ytChannel?.subscribers ?? 0,
        color: "#DC2626",
      },
    ];
  }, [crossMetricView, followers, monthMetrics.views, summary.engagementRate, ytChannel?.subscribers, ytRecent?.recentViews, ytRecent?.engagementRate, ytV2Totals]);

  const noPostsReason = liveLoading
    ? "Loading posts from Meta…"
    : liveQuery.error ||
      liveData?.reason ||
      "No posts were returned for this account.";

  return (
    <div className="flex flex-col gap-8 w-full animate-fade-in pb-12">
      
      {/* ─── META STATUS BANNER ────────────────────────────────────────── */}
      {statusIsCurrent && !metaStatus.connected ? (
        <div className="bg-gradient-to-r from-indigo-500/10 via-purple-500/10 to-pink-500/10 border border-indigo-200/80 dark:border-indigo-900/60 rounded-3xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm backdrop-blur-sm">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-600 text-white flex items-center justify-center shadow-md shadow-indigo-200 dark:shadow-none shrink-0">
              <Zap className="w-6 h-6 fill-current animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-black text-slate-900 dark:text-white">
                  Meta is not connected for {activeAccount.name}
                </h4>
                <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300 text-[10px] font-black uppercase">
                  Action needed
                </span>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium mt-1 max-w-2xl leading-relaxed">
                Connect <span className="font-bold text-slate-800 dark:text-slate-200">@{activeAccount.defaultUsername}</span> to load live posts, insights and publishing. {metaStatus.message || ""}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => onNavigate("settings")}
              className="px-4 py-2.5 rounded-xl bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-bold text-xs border border-slate-200 dark:border-slate-700 shadow-sm transition-all cursor-pointer"
            >
              Connect Meta
            </button>
            <button
              onClick={() => onNavigate("instagram-analyzer")}
              className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs transition-all shadow-md shadow-indigo-200 dark:shadow-none cursor-pointer flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Deep Profile Audit</span>
            </button>
          </div>
        </div>
      ) : null}

      {/* ─── ROW 1: EXECUTIVE KPI SUMMARY (4 CARDS) ────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5">
        
        {/* KPI 1: Follower Count & Weekly / Monthly Growth */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <UserPlus className="w-5 h-5" />
            </div>
            <MeasuredChip />
          </div>
          <div>
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Followers &amp; Growth
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {fmtInt(followers)}
              </h3>
              <span className="text-xs font-semibold text-slate-400">@{handle}</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold mt-2">
              <span className="text-emerald-600 dark:text-emerald-400">
                7d: {fmtSigned(fg?.weeklyGrowth)} {fg?.weeklyGrowthPct != null ? `(${fmtPct(fg.weeklyGrowthPct)})` : ""}
              </span>
              <span className="text-indigo-600 dark:text-indigo-400">
                28d: {fmtSigned(fg?.monthlyGrowth)} {fg?.monthlyGrowthPct != null ? `(${fmtPct(fg.monthlyGrowthPct)})` : ""}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 2: Content Views (Weekly & Monthly) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="w-10 h-10 rounded-2xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center">
              <Eye className="w-5 h-5" />
            </div>
            <MeasuredChip />
          </div>
          <div>
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Content Views (7d / 28d)
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {fmtInt(monthMetrics.views)}
              </h3>
              <span className="text-xs font-semibold text-slate-400">monthly (28d)</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold mt-2">
              <span className="text-purple-600 dark:text-purple-400">
                Weekly (7d): {fmtInt(weekMetrics.views)}
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-medium">
                {weekMetrics.views != null ? `${fmtInt(weekMetrics.views / 7)}/day avg` : "Loading Meta insights…"}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 3: Reach & Engagement Rate */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="w-10 h-10 rounded-2xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400 flex items-center justify-center">
              <TrendingUp className="w-5 h-5" />
            </div>
            <MeasuredChip />
          </div>
          <div>
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Reach &amp; Engagement
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {summary.engagementRate == null ? "—" : `${summary.engagementRate.toFixed(2)}%`}
              </h3>
              <span className="text-xs font-semibold text-slate-400">
                {summary.postCount ? `${fmtInt(summary.totalInteractions)} post interactions` : "per post"}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold mt-2">
              <span className="text-rose-600 dark:text-rose-400">
                Reach 7d: {fmtInt(weekMetrics.reach)}
              </span>
              <span className="text-slate-600 dark:text-slate-300">
                28d: {fmtInt(monthMetrics.reach)}
              </span>
            </div>
          </div>
        </div>

        {/* KPI 4: Profile Visits (Weekly & Monthly) */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="w-10 h-10 rounded-2xl bg-amber-50 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400 flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <MeasuredChip />
          </div>
          <div>
            <p className="text-[10px] font-black text-slate-400 uppercase tracking-widest">
              Profile Visits (7d / 28d)
            </p>
            <div className="flex items-baseline gap-2 mt-1">
              <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
                {fmtInt(monthMetrics.profileViews)}
              </h3>
              <span className="text-xs font-semibold text-slate-400">monthly (28d)</span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-bold mt-2">
              <span className="text-amber-600 dark:text-amber-400">
                Weekly (7d): {fmtInt(weekMetrics.profileViews)}
              </span>
              <span className="text-slate-500 dark:text-slate-400 font-medium">
                Link clicks: {fmtInt(monthMetrics.websiteClicks)}
              </span>
            </div>
          </div>
        </div>

      </div>

      {/* ─── ROW 1.25: CROSS-CHANNEL EXECUTIVE COMPARISON (IG + YOUTUBE) ─ */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* LEFT: Cross-Channel Visual Graph & Audience Share (5 Cols) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                  Instagram vs YouTube Pulse
                </h3>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                Unified cross-channel visual comparison for {activeAccount.name}
              </p>
            </div>

            <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl shrink-0 self-start">
              {[
                { id: "audience", label: "Audience" },
                { id: "views", label: "Views" },
                { id: "engagement", label: "Eng %" },
              ].map((m) => (
                <button
                  key={m.id}
                  onClick={() => setCrossMetricView(m.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                    crossMetricView === m.id
                      ? "bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-sm"
                      : "text-slate-400 hover:text-slate-600"
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="h-52 w-full min-w-0">
            <ResponsiveContainer width="100%" height={208}>
              <BarChart data={crossChartData} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" opacity={0.6} />
                <XAxis dataKey="channel" axisLine={false} tickLine={false} tick={{ fontSize: 11, fontWeight: 700, fill: "#64748B" }} />
                <YAxis axisLine={false} tickLine={false} tick={{ fontSize: 10, fontWeight: 600, fill: "#94A3B8" }} />
                <Tooltip
                  formatter={(val) =>
                    crossMetricView === "engagement"
                      ? [`${Number(val).toFixed(2)}%`, "Engagement"]
                      : [Number(val).toLocaleString(), crossMetricView === "views" ? "Views" : "Audience"]
                  }
                />
                <Bar dataKey="value" radius={[12, 12, 4, 4]} barSize={56}>
                  {crossChartData.map((entry, idx) => (
                    <Cell key={`cell-${idx}`} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Combined Audience Split Bar */}
          <div className="space-y-2 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="flex items-center justify-between text-xs font-bold">
              <span className="text-slate-500">Combined Audience Base</span>
              <span className="text-slate-900 dark:text-white font-black">{combinedAudience > 0 ? combinedAudience.toLocaleString() : "—"}</span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              <div className="h-full bg-indigo-600 transition-all" style={{ width: `${igAudiencePct}%` }} />
              <div className="h-full bg-red-600 transition-all" style={{ width: `${ytAudiencePct}%` }} />
            </div>
            <div className="flex items-center justify-between text-[11px] font-bold">
              <span className="text-indigo-600">IG: {igAudiencePct}% ({fmtInt(followers)})</span>
              <span className="text-red-600">YT: {ytAudiencePct}% ({fmtInt(ytChannel?.subscribers)})</span>
            </div>
          </div>
        </div>

        {/* RIGHT: Cross-Channel Tabular Executive Matrix (7 Cols) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-red-600" />
                <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                  Cross-Platform Executive Scorecard
                </h3>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                Side-by-side tabular comparison of Instagram (@{handle}) &amp; YouTube ({ytChannel?.handle || activeAccount.youtubeChannel || "Unlinked"})
              </p>
            </div>
            <button
              onClick={() => onNavigate("youtube-analytics")}
              className="text-xs font-bold text-red-600 hover:underline cursor-pointer flex items-center gap-1 shrink-0"
            >
              <span>Open YouTube Dashboard</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-100 dark:border-slate-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-100 dark:border-slate-800 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                  <th className="py-3 px-4">KPI Metric</th>
                  <th className="py-3 px-4 text-right text-indigo-600 dark:text-indigo-400">Instagram</th>
                  <th className="py-3 px-4 text-right text-red-600 dark:text-red-400">YouTube</th>
                  <th className="py-3 px-4 text-right">Combined / Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-semibold">
                <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200 font-bold">Audience Base</td>
                  <td className="py-3 px-4 text-right font-mono">{fmtInt(followers)}</td>
                  <td className="py-3 px-4 text-right font-mono">{fmtInt(ytChannel?.subscribers)}</td>
                  <td className="py-3 px-4 text-right font-mono font-black text-slate-900 dark:text-white">{combinedAudience > 0 ? combinedAudience.toLocaleString() : "—"}</td>
                </tr>
                <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200 font-bold">28d Net Growth</td>
                  <td className="py-3 px-4 text-right font-mono text-emerald-600">{fmtSigned(fg?.monthlyGrowth)}</td>
                  <td className="py-3 px-4 text-right font-mono text-emerald-600">{ytV2Totals ? fmtSigned(ytV2Totals.netSubscribers) : "Connect v2"}</td>
                  <td className="py-3 px-4 text-right font-mono font-black text-emerald-700">
                    {fg?.monthlyGrowth != null || ytV2Totals ? fmtSigned((fg?.monthlyGrowth || 0) + (ytV2Totals?.netSubscribers || 0)) : "—"}
                  </td>
                </tr>
                <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200 font-bold">Weekly Views (7d)</td>
                  <td className="py-3 px-4 text-right font-mono">{fmtInt(weekMetrics.views)}</td>
                  <td className="py-3 px-4 text-right font-mono">{ytV2Weekly ? fmtInt(ytV2Weekly.views) : "Connect v2"}</td>
                  <td className="py-3 px-4 text-right font-mono font-black text-slate-900 dark:text-white">
                    {weekMetrics.views != null || ytV2Weekly ? fmtInt((weekMetrics.views || 0) + (ytV2Weekly?.views || 0)) : "—"}
                  </td>
                </tr>
                <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200 font-bold">Monthly Views (28d)</td>
                  <td className="py-3 px-4 text-right font-mono">{fmtInt(monthMetrics.views)}</td>
                  <td className="py-3 px-4 text-right font-mono">
                    {ytV2Totals ? fmtInt(ytV2Totals.views) : ytRecent?.recentViews != null ? `${fmtInt(ytRecent.recentViews)} (${ytRecent.videosAnalyzed} vids)` : "—"}
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-black text-slate-900 dark:text-white">
                    {monthMetrics.views != null || ytV2Totals ? fmtInt((monthMetrics.views || 0) + (ytV2Totals?.views || 0)) : fmtInt(monthMetrics.views)}
                  </td>
                </tr>
                <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200 font-bold">Engagement Rate</td>
                  <td className="py-3 px-4 text-right font-mono">{summary.engagementRate != null ? `${summary.engagementRate.toFixed(2)}%` : "—"}</td>
                  <td className="py-3 px-4 text-right font-mono">{ytRecent?.engagementRate != null ? `${ytRecent.engagementRate.toFixed(2)}%` : "—"}</td>
                  <td className="py-3 px-4 text-right text-[11px] text-slate-500">
                    {(summary.engagementRate || 0) >= (ytRecent?.engagementRate || 0) ? "IG leading" : "YT leading"}
                  </td>
                </tr>
                <tr className="hover:bg-slate-50/50 dark:hover:bg-slate-800/30">
                  <td className="py-3 px-4 text-slate-700 dark:text-slate-200 font-bold">Deep Intent / Watch</td>
                  <td className="py-3 px-4 text-right font-mono">{fmtInt(monthMetrics.profileViews)} visits</td>
                  <td className="py-3 px-4 text-right font-mono">{ytV2Totals ? `${ytV2Totals.hoursWatched} hrs` : `${fmtInt(ytChannel?.totalViews)} all-time`}</td>
                  <td className="py-3 px-4 text-right text-[11px] text-slate-500">
                    {ytV2Totals ? `Avg ${ytV2Totals.avgViewPercentage ?? "—"}%` : ytQuery.loading ? "Syncing YT..." : "v3 public"}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* ─── ROW 1.5: FOLLOWER GROWTH & WEEKLY vs MONTHLY SNAPSHOT ─────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

        {/* LEFT: Daily Follower Count & Net Growth Trajectory (7 Cols) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Users className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                  Follower Count &amp; Net Growth
                </h3>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                Daily measured follower trajectory from Meta Insights ({followerWindow === "week" ? "last 7 days" : "last 28 days"})
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                <button
                  onClick={() => setFollowerWindow("week")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    followerWindow === "week"
                      ? "bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-300 shadow-sm"
                      : "text-slate-400 hover:text-slate-600"
                  }`}
                >
                  Weekly (7D)
                </button>
                <button
                  onClick={() => setFollowerWindow("month")}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    followerWindow === "month"
                      ? "bg-white dark:bg-slate-700 text-emerald-600 dark:text-emerald-300 shadow-sm"
                      : "text-slate-400 hover:text-slate-600"
                  }`}
                >
                  Monthly (28D)
                </button>
              </div>
              <button
                onClick={() => {
                  statusQuery.refresh();
                  liveQuery.refresh();
                  overviewQuery.refresh();
                }}
                disabled={isRefreshingAny}
                title={lastSyncedAt ? `Last synced ${formatCacheAge(lastSyncedAt)}` : "Sync from Meta"}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingAny ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">
                  {isRefreshingAny ? "Syncing" : lastSyncedAt ? formatCacheAge(lastSyncedAt) : "Sync"}
                </span>
              </button>
            </div>
          </div>

          <div className="h-56 w-full relative">
            {followerChartData.length === 0 && (
              <div className="absolute inset-0 z-10 flex items-center justify-center text-center px-6">
                <p className="text-xs font-bold text-slate-400 bg-white/90 dark:bg-slate-900/90 px-4 py-2 rounded-xl">
                  {overviewQuery.loading ? "Loading follower insights from Meta…" : overviewQuery.error || "Daily follower time-series unavailable for this account."}
                </p>
              </div>
            )}
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={200}>
              <AreaChart data={followerChartData} margin={{ top: 10, right: 12, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="followersGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10B981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10B981" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" opacity={0.6} />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  minTickGap={16}
                  tick={{ fontSize: 11, fontWeight: 700, fill: "#94A3B8" }}
                />
                <YAxis
                  domain={["dataMin - 2", "dataMax + 2"]}
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 10, fontWeight: 600, fill: "#94A3B8" }}
                  tickFormatter={(v) => Math.round(v).toLocaleString()}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const pt = payload[0].payload;
                      return (
                        <div className="bg-slate-900/95 text-white p-3 rounded-2xl shadow-xl border border-slate-800 text-xs space-y-1">
                          <p className="font-black text-slate-300">{pt.label}</p>
                          <p className="font-bold text-emerald-400">
                            Followers: {fmtInt(pt.followers)}
                          </p>
                          <p className="font-bold text-slate-200">
                            Daily Net Change: {fmtSigned(pt.gained)}
                          </p>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="followers"
                  stroke="#10B981"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#followersGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-center">
            <div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                {followerWindow === "week" ? "7d Start" : "28d Start"}
              </p>
              <p className="text-sm font-black text-slate-700 dark:text-slate-200 mt-0.5">
                {fmtInt(followerWindow === "week" ? fg?.weeklyStartFollowers : fg?.monthlyStartFollowers)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">
                {followerWindow === "week" ? "Weekly Net" : "Monthly Net"}
              </p>
              <p className="text-sm font-black text-emerald-600 dark:text-emerald-400 mt-0.5">
                {fmtSigned(followerWindow === "week" ? fg?.weeklyGrowth : fg?.monthlyGrowth)}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Growth Rate</p>
              <p className="text-sm font-black text-indigo-600 dark:text-indigo-400 mt-0.5">
                {fmtPct(followerWindow === "week" ? fg?.weeklyGrowthPct : fg?.monthlyGrowthPct)}
              </p>
            </div>
          </div>
        </div>

        {/* RIGHT: Weekly vs Monthly Account Scorecard & Format Mix (5 Cols) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                Weekly vs Monthly Performance
              </h3>
            </div>
            <MeasuredChip />
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            <div className="grid grid-cols-3 py-2 text-[10px] font-black text-slate-400 uppercase tracking-wider">
              <span>Metric</span>
              <span className="text-right">Weekly (7d)</span>
              <span className="text-right">Monthly (28d)</span>
            </div>
            {[
              ["Views", fmtInt(weekMetrics.views), fmtInt(monthMetrics.views)],
              ["Reach", fmtInt(weekMetrics.reach), fmtInt(monthMetrics.reach)],
              ["Follower Growth", fmtSigned(fg?.weeklyGrowth), fmtSigned(fg?.monthlyGrowth)],
              ["Profile Visits", fmtInt(weekMetrics.profileViews), fmtInt(monthMetrics.profileViews)],
              ["Accounts Engaged", fmtInt(weekMetrics.accountsEngaged), fmtInt(monthMetrics.accountsEngaged)],
              ["Interactions", fmtInt(weekMetrics.totalInteractions), fmtInt(monthMetrics.totalInteractions)],
            ].map(([label, wk, mo]) => (
              <div key={label} className="grid grid-cols-3 py-2.5 items-center font-bold">
                <span className="text-slate-600 dark:text-slate-300">{label}</span>
                <span className="text-right font-mono text-indigo-600 dark:text-indigo-400">{wk}</span>
                <span className="text-right font-mono text-slate-900 dark:text-white">{mo}</span>
              </div>
            ))}
          </div>

          {/* 28d High-Intent Actions + Content Format Mix */}
          <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <p className="text-[9px] font-black text-slate-400 uppercase">28d Saves</p>
                <p className="text-sm font-black text-slate-800 dark:text-white mt-0.5">{fmtInt(monthMetrics.saves)}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <p className="text-[9px] font-black text-slate-400 uppercase">28d Shares</p>
                <p className="text-sm font-black text-slate-800 dark:text-white mt-0.5">{fmtInt(monthMetrics.shares)}</p>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                <p className="text-[9px] font-black text-slate-400 uppercase">Link Clicks</p>
                <p className="text-sm font-black text-slate-800 dark:text-white mt-0.5">{fmtInt(monthMetrics.websiteClicks)}</p>
              </div>
            </div>

            {summary.postCount > 0 && (
              <div className="flex flex-wrap gap-2">
                {summary.byFormat.map((f) => (
                  <span
                    key={f.key}
                    className="px-2.5 py-1 rounded-xl bg-indigo-50/70 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold"
                  >
                    {f.label}: {f.count} ({fmtInt(f.avgInteractions)} avg)
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

      </div>

      {/* ─── ROW 2: MAIN GROWTH CHART & LIVE LEADERBOARD ───────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* LEFT: Multi-Channel Discovery & Impressions Area Chart (7 Cols) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                  Interactions by Publish Week
                </h3>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                Likes + comments on posts published each week, by format (UTC weeks)
              </p>
            </div>

            {/* Time Toggle Pills + Refresh */}
            <div className="flex items-center gap-2 shrink-0 self-start sm:self-auto">
              <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
                <button
                  onClick={() => setWeeksShown(4)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    weeksShown === 4
                      ? "bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-sm"
                      : "text-slate-400 hover:text-slate-600"
                  }`}
                >
                  Last 4 Weeks
                </button>
                <button
                  onClick={() => setWeeksShown(12)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    weeksShown === 12
                      ? "bg-white dark:bg-slate-700 text-indigo-600 dark:text-indigo-300 shadow-sm"
                      : "text-slate-400 hover:text-slate-600"
                  }`}
                >
                  Last 12 Weeks
                </button>
              </div>
              <button
                onClick={() => {
                  statusQuery.refresh();
                  liveQuery.refresh();
                  overviewQuery.refresh();
                }}
                disabled={isRefreshingAny}
                title={lastSyncedAt ? `Last synced ${formatCacheAge(lastSyncedAt)}` : "Refresh from Meta"}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingAny ? "animate-spin" : ""}`} />
                <span className="hidden sm:inline">
                  {isRefreshingAny ? "Syncing" : lastSyncedAt ? formatCacheAge(lastSyncedAt) : "Sync"}
                </span>
              </button>
            </div>
          </div>

          {/* Recharts Area Chart */}
          <div className="h-64 w-full relative">
            {!summary.postCount && (
              <div className="absolute inset-0 z-10 flex items-center justify-center text-center px-6">
                <p className="text-xs font-bold text-slate-400 bg-white/90 dark:bg-slate-900/90 px-4 py-2 rounded-xl">{noPostsReason}</p>
              </div>
            )}
            <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={220}>
              <AreaChart data={weekly} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="reelsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#6366F1" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="#6366F1" stopOpacity={0.0} />
                  </linearGradient>
                  <linearGradient id="carouselsGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#EC4899" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#EC4899" stopOpacity={0.0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" opacity={0.6} />
                <XAxis
                  dataKey="label"
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 11, fontWeight: 700, fill: "#94A3B8" }}
                />
                <YAxis
                  axisLine={false}
                  tickLine={false}
                  tick={{ fontSize: 10, fontWeight: 600, fill: "#94A3B8" }}
                  tickFormatter={(val) => `${val >= 1000 ? `${(val / 1000).toFixed(0)}k` : val}`}
                />
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const week = payload[0].payload;
                      return (
                        <div className="bg-slate-900/95 text-white p-3 rounded-2xl shadow-xl border border-slate-800 text-xs space-y-1">
                          <p className="font-black text-slate-300 mb-1">Week of {label} · {week.posts} post{week.posts === 1 ? "" : "s"}</p>
                          {[["Reels", week.reels, "bg-indigo-500"], ["Carousels", week.carousels, "bg-pink-500"], ["Static", week.static, "bg-amber-500"]].map(([name, value, dot]) => (
                            <div key={name} className="flex items-center justify-between gap-4">
                              <span className="flex items-center gap-1.5 font-bold text-slate-200">
                                <span className={`w-2 h-2 rounded-full ${dot}`} /> {name}:
                              </span>
                              <span className="font-mono font-bold">{value.toLocaleString()}</span>
                            </div>
                          ))}
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="reels"
                  stroke="#6366F1"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#reelsGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="carousels"
                  stroke="#EC4899"
                  strokeWidth={2}
                  fillOpacity={1}
                  fill="url(#carouselsGrad)"
                />
                <Area
                  type="monotone"
                  dataKey="static"
                  stroke="#F59E0B"
                  strokeWidth={2}
                  fillOpacity={0}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          {/* Chart footer — measured from this account's own posts */}
          <div className="grid grid-cols-3 gap-4 pt-3 border-t border-slate-100 dark:border-slate-800 text-center">
            <div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Avg Interactions</p>
              <p className="text-sm font-black text-indigo-600 dark:text-indigo-400 mt-0.5">{fmtInt(summary.avgInteractions)} / post</p>
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Posts in Window</p>
              <p className="text-sm font-black text-pink-600 dark:text-pink-400 mt-0.5">{summary.postCount || "—"}</p>
            </div>
            <div>
              <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider">Best Publish Day</p>
              <p className="text-sm font-black text-emerald-600 dark:text-emerald-400 mt-0.5" title="Weekday (UTC) whose posts average the most interactions; needs 2+ posts that day">
                {bestDay ? `${bestDay.day} · ${fmtInt(bestDay.avgInteractions)} avg (${bestDay.posts} posts)` : "—"}
              </p>
            </div>
          </div>
        </div>

        {/* RIGHT: Top posts by measured interactions (5 Cols) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Flame className="w-5 h-5 text-amber-500" />
              <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                Top Posts by Interactions
              </h3>
              <span className="text-[10px] font-bold text-slate-400">@{handle}</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-0.5 rounded-lg">
                <button
                  onClick={() => setPostsViewMode("cards")}
                  className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer ${postsViewMode === "cards" ? "bg-white dark:bg-slate-700 text-indigo-600 shadow-sm" : "text-slate-400"}`}
                >
                  Cards
                </button>
                <button
                  onClick={() => setPostsViewMode("table")}
                  className={`px-2 py-1 rounded-md text-[10px] font-bold cursor-pointer ${postsViewMode === "table" ? "bg-white dark:bg-slate-700 text-indigo-600 shadow-sm" : "text-slate-400"}`}
                >
                  Table
                </button>
              </div>
              <button
                onClick={() => onNavigate("campaign-hub")}
                className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer flex items-center gap-1"
              >
                <span>View All</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Posts Leaderboard List or Table */}
          {postsViewMode === "table" && rankedPosts.length > 0 ? (
            <div className="overflow-x-auto max-h-80 overflow-y-auto rounded-2xl border border-slate-100 dark:border-slate-800 flex-1">
              <table className="w-full text-left border-collapse text-[11px]">
                <thead className="sticky top-0 bg-slate-50 dark:bg-slate-800 z-10 border-b border-slate-100 dark:border-slate-700 text-[10px] font-black text-slate-400 uppercase">
                  <tr>
                    <th className="py-2 px-3">#</th>
                    <th className="py-2 px-2">Post</th>
                    <th className="py-2 px-2">Type</th>
                    <th className="py-2 px-2 text-right">Likes</th>
                    <th className="py-2 px-2 text-right">Cmts</th>
                    <th className="py-2 px-2 text-right">Eng %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {rankedPosts.slice(0, 15).map((post, idx) => (
                    <tr key={post.id || idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-3 font-black text-slate-400">{idx + 1}</td>
                      <td className="py-2 px-2 max-w-[160px]">
                        <p className="font-semibold text-slate-700 dark:text-slate-200 truncate">{post.caption || "(no caption)"}</p>
                      </td>
                      <td className="py-2 px-2">
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-black uppercase">
                          {post.contentType || "Post"}
                        </span>
                      </td>
                      <td className="py-2 px-2 text-right font-mono font-bold text-rose-600">{fmtInt(post.likes)}</td>
                      <td className="py-2 px-2 text-right font-mono text-slate-600">{fmtInt(post.comments)}</td>
                      <td className="py-2 px-2 text-right font-mono font-bold text-emerald-600">
                        {followers ? `${((interactionsOf(post) / followers) * 100).toFixed(2)}%` : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
          <div className="space-y-3 flex-1 overflow-y-auto max-h-80 custom-scroll pr-1">
            {topPosts.length === 0 && (
              <div className="h-full min-h-40 flex flex-col items-center justify-center text-center gap-2 text-slate-400">
                <Film className="w-8 h-8 opacity-40" />
                <p className="text-xs font-bold max-w-xs">{noPostsReason}</p>
              </div>
            )}
            {topPosts.map((post, idx) => (
              <div
                key={post.id || idx}
                className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/60 dark:border-slate-700/60 hover:border-indigo-300 dark:hover:border-indigo-700 transition-all flex flex-col gap-2 group"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-6 h-6 rounded-full bg-gradient-to-tr from-amber-500 to-indigo-600 text-white font-black text-[10px] flex items-center justify-center shrink-0">
                      #{idx + 1}
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[9px] font-black uppercase tracking-wider">
                      {post.contentType || "Post"}
                    </span>
                  </div>
                  <span className="text-[10px] font-extrabold text-emerald-600 dark:text-emerald-400 flex items-center gap-1" title="Likes + comments as a share of followers">
                    <TrendingUp className="w-3 h-3" />
                    {followers ? `${((interactionsOf(post) / followers) * 100).toFixed(2)}%` : "—"}
                  </span>
                </div>

                <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 line-clamp-2 leading-relaxed">
                  {post.caption || "(no caption)"}
                </p>

                {/* Metrics + Action Row */}
                <div className="flex items-center justify-between pt-1 border-t border-slate-200/40 dark:border-slate-700/40 text-[11px] text-slate-500 dark:text-slate-400 font-bold">
                  <div className="flex items-center gap-3">
                    <span className="flex items-center gap-1 text-rose-500">
                      <Heart className="w-3 h-3 fill-current" /> {fmtInt(post.likes)}
                    </span>
                    <span className="flex items-center gap-1">
                      <MessageCircle className="w-3 h-3" /> {fmtInt(post.comments)}
                    </span>
                    {post.timestamp && (
                      <span className="flex items-center gap-1 text-slate-400">
                        <Calendar className="w-3 h-3" /> {new Date(post.timestamp).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                      </span>
                    )}
                  </div>

                  <button
                    onClick={() => {
                      if (onGoToStudio) {
                        onGoToStudio(post.caption);
                      } else {
                        onNavigate("studio");
                      }
                    }}
                    className="text-[10px] font-extrabold text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 flex items-center gap-0.5 opacity-90 group-hover:opacity-100 cursor-pointer"
                  >
                    <span>Remix</span>
                    <ArrowUpRight className="w-3 h-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
          )}
        </div>

      </div>

      {/* ─── ROW 3: HASHTAG ECOSYSTEM & AUDIENCE DEMOGRAPHICS ──────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* LEFT: Strategic Hashtag Engine & Multipliers (7 Cols) */}
        <div className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <Hash className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
                <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                  Hashtag Performance
                </h3>
              </div>
              <p className="text-xs text-slate-400 font-medium mt-0.5">
                Avg interactions on posts using each tag vs your average post (tags on 2+ posts)
              </p>
            </div>
            <button
              onClick={() => onNavigate("composer")}
              className="px-3 py-1.5 rounded-xl bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold text-xs hover:bg-indigo-100 transition-all cursor-pointer"
            >
              + Create Post with Tags
            </button>
          </div>

          {/* Hashtag Cards Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
            {tagLift.length === 0 && (
              <p className="sm:col-span-2 md:col-span-3 text-xs font-bold text-slate-400 py-6 text-center">
                {summary.postCount ? "No hashtag appears on 2 or more of your recent posts yet." : noPostsReason}
              </p>
            )}
            {tagLift.map((item, i) => (
              <div
                key={item.tag}
                className={`p-3.5 rounded-2xl border ${TAG_COLORS[i % TAG_COLORS.length]} flex flex-col justify-between gap-2 transition-all hover:scale-[1.02] cursor-pointer`}
                onClick={() => {
                  if (onGoToStudio) {
                    onGoToStudio(item.tag);
                  } else {
                    onNavigate("composer");
                  }
                }}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black">{item.tag}</span>
                  <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-white/60 dark:bg-slate-900/60 shadow-sm" title="Avg interactions on these posts ÷ your average post">
                    {item.lift.toFixed(1)}x
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10px] font-semibold opacity-90 pt-1 border-t border-current/10">
                  <span>{item.posts} posts</span>
                  <span>{fmtInt(item.avgInteractions)} avg</span>
                </div>
              </div>
            ))}
          </div>

          <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/60 dark:border-slate-700/60 flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-indigo-600 shrink-0" />
              <span className="text-slate-600 dark:text-slate-300 font-medium">
                {tagLift[0]
                  ? <>Posts with <span className="font-bold text-indigo-600">{tagLift[0].tag}</span> average {tagLift[0].lift.toFixed(1)}× your typical interactions across {tagLift[0].posts} posts. A small sample — treat it as a lead, not a rule.</>
                  : "Hashtag comparisons appear once a tag has been used on two or more recent posts."}
              </span>
            </div>
          </div>
        </div>

        {/* RIGHT: Audience Demographics (Measured Highlights + Link to Deep Insights) */}
        <div className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
              <h3 className="text-base font-black text-slate-900 dark:text-white tracking-tight">
                Audience Demographics
              </h3>
            </div>
            <button
              onClick={() => onNavigate("analytics")}
              className="text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer flex items-center gap-1"
            >
              <span>Deep Insights</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {overview?.demographics ? (
            <div className="space-y-4">
              {overview.demographics.topCities?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <MapPin className="w-3 h-3" /> Top Cities
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {overview.demographics.topCities.map((c) => (
                      <div key={c.name} className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-700 dark:text-slate-200 truncate pr-2">{c.name}</span>
                        <span className="font-mono font-black text-indigo-600 dark:text-indigo-400">{fmtInt(c.count)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {overview.demographics.topAgeGender?.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider flex items-center gap-1">
                    <Globe className="w-3 h-3" /> Top Segments (Age · Gender)
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {overview.demographics.topAgeGender.map((seg) => (
                      <span
                        key={seg.name}
                        className="px-2.5 py-1 rounded-xl bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 text-[11px] font-bold"
                      >
                        {seg.name.replace(".", " · ")}: {fmtInt(seg.count)}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
                <span>{overview?.following != null ? `Following ${fmtInt(overview.following)}` : "Live Meta Insights"}</span>
                <span className="font-bold text-slate-700 dark:text-slate-300">{overview?.mediaCount ? `${fmtInt(overview.mediaCount)} total posts` : ""}</span>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-6">
              <p className="text-xs text-slate-500 dark:text-slate-400 font-medium max-w-xs leading-relaxed">
                {overviewQuery.loading
                  ? "Loading audience demographics from Meta…"
                  : "Follower age, gender, city and country appear once Meta demographic breakdowns are available (100+ followers)."}
              </p>
              <button
                onClick={() => onNavigate("analytics")}
                className="px-4 py-2 rounded-xl bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 font-bold text-xs hover:bg-indigo-100 transition-all cursor-pointer flex items-center gap-1.5"
              >
                <span>Open Analytics → Deep Insights</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

      </div>

      {/* ─── ROW 4: AI AGENT ACTION CARDS (3 COLS) ──────────────────────── */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        
        {/* Action 1: Research Lab */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Zap className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-black text-slate-900 dark:text-white">
              AI Educational Signals &amp; R&amp;D
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
              Crawl YouTube, Reddit, Instagram and News for educational policy changes (NEP 2026, AI in classroom) to generate viral hooks.
            </p>
          </div>
          <button
            onClick={() => onNavigate("research")}
            className="w-full py-2.5 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs transition-all shadow-md shadow-indigo-200 dark:shadow-none cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span>Launch Research Lab</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Action 2: Multi-Format Content Studio */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-2xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center">
              <Sparkles className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-black text-slate-900 dark:text-white">
              AI Multi-Format Studio
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
              Generate 30-second Reels, high-converting carousel slides, and LinkedIn thought-leadership bundles in 1 click.
            </p>
          </div>
          <button
            onClick={() => onNavigate("studio")}
            className="w-full py-2.5 px-4 rounded-xl bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs transition-all shadow-md shadow-purple-200 dark:shadow-none cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span>Open Content Studio</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Action 3: Meta Broadcast Calendar */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm hover:shadow-md transition-all flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
              <Calendar className="w-5 h-5" />
            </div>
            <h4 className="text-sm font-black text-slate-900 dark:text-white">
              Automated 30-Day Broadcast Calendar
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
              Auto-fill your monthly posting grid from this account’s measured follower-activity and post-performance data.
            </p>
          </div>
          <button
            onClick={() => onNavigate("calendar")}
            className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-all shadow-md shadow-emerald-200 dark:shadow-none cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span>Plan Content Calendar</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

      </div>

      {/* ─── ROW 5: SAVED STRATEGIES & CONTENT LIBRARY ─────────────────── */}
      <SavedStrategiesSection
        onNavigate={onNavigate}
        onStartResearch={onStartResearch}
        onGoToStudio={onGoToStudio}
      />

    </div>
  );
}

/* ─── SAVED STRATEGIES & CALENDARS COMPONENT ───────────────────────────── */
function SavedStrategiesSection({ onNavigate, onStartResearch, onGoToStudio }) {
  const { activeAccount } = useAccount();
  const savedStrategies = useSavedStrategies(activeAccount.storagePrefix);
  const contentHistory = useContentHistory(activeAccount.storagePrefix);
  const [activeTab, setActiveTab] = useState("strategies");
  const [expandedId, setExpandedId] = useState(null);

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col gap-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-100 dark:border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shadow-sm">
            <Bookmark className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-black text-slate-900 dark:text-white">
              Saved Content Strategies &amp; Asset Vault
            </h3>
            <p className="text-xs text-slate-400 font-medium mt-0.5">
              Quick access to your persistent AI calendars, pillar plans, and production-ready drafts
            </p>
          </div>
        </div>

        {/* Tab Switcher */}
        <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
          <button
            onClick={() => setActiveTab("strategies")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === "strategies"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
            }`}
          >
            Saved Strategies ({savedStrategies.length})
          </button>
          <button
            onClick={() => setActiveTab("calendars")}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              activeTab === "calendars"
                ? "bg-indigo-600 text-white shadow-sm"
                : "text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
            }`}
          >
            Draft Library ({contentHistory.length})
          </button>
        </div>
      </div>

      {activeTab === "strategies" ? (
        savedStrategies.length === 0 ? (
          <div className="text-center py-10 px-4 bg-slate-50/50 dark:bg-slate-800/30 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950 text-indigo-500 flex items-center justify-center mx-auto mb-3">
              <Sparkles className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-black text-slate-700 dark:text-slate-200">
              No Custom Strategies Saved Yet
            </h4>
            <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 font-medium">
              Generate an AI strategy in the Content Planner and click "Save Strategy" to pin it to your executive dashboard.
            </p>
            <button
              onClick={() => onNavigate("calendar")}
              className="mt-4 px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-all shadow-md cursor-pointer inline-flex items-center gap-2"
            >
              <Calendar className="w-4 h-4" /> Go to Content Planner
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {savedStrategies.map((strat) => {
              const isExpanded = expandedId === strat.id;
              const insights = strat.insights || {};
              const format = insights.bestFormat || "Reel";
              const formattedDate = strat.savedAt
                ? new Date(strat.savedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })
                : "Active Strategy";

              return (
                <div
                  key={strat.id}
                  className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4 hover:border-indigo-300 dark:hover:border-indigo-700 transition-all shadow-sm flex flex-col justify-between gap-3 group"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[10px] font-black uppercase tracking-wider">
                        {strat.niche || "EdTech & Startup"}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold text-slate-400">{formattedDate}</span>
                        <button
                          onClick={() => deleteStrategy(strat.id, activeAccount.storagePrefix)}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                          title="Delete strategy"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div>
                      <h4 className="text-xs font-black text-slate-800 dark:text-white flex items-center justify-between">
                        <span>{strat.type || "AI Multi-Pillar Strategy"}</span>
                        <span className="text-[10px] font-bold text-slate-500">
                          {strat.calendarCount || strat.calendar?.length || 0} Scheduled Posts
                        </span>
                      </h4>
                      {insights.formatInsight && (
                        <p className="text-xs text-slate-500 dark:text-slate-400 font-medium leading-relaxed mt-1 line-clamp-2">
                          {insights.formatInsight}
                        </p>
                      )}
                    </div>

                    {/* Meta badges */}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <span className="px-2 py-0.5 rounded-md bg-purple-50 dark:bg-purple-950 text-purple-700 dark:text-purple-300 border border-purple-200/50 dark:border-purple-800 text-[10px] font-bold">
                        Top Format: {format}
                      </span>
                      {insights.bestPostingHours && (
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200/50 dark:border-blue-800 text-[10px] font-bold">
                          Peak: {insights.bestPostingHours.map((h) => `${h}:00`).join(", ")}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-200/50 dark:border-slate-700/50">
                    <button
                      onClick={() => onNavigate("calendar")}
                      className="flex-1 py-2 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black uppercase tracking-wider flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
                    >
                      <Calendar className="w-3.5 h-3.5" /> Open in Planner
                    </button>
                    {strat.calendar && strat.calendar.length > 0 && (
                      <button
                        onClick={() => setExpandedId(isExpanded ? null : strat.id)}
                        className="py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-xs font-bold transition-all cursor-pointer"
                      >
                        {isExpanded ? "Hide" : "Preview"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        /* Drafts View */
        contentHistory.length === 0 ? (
          <div className="text-center py-10 px-4 bg-slate-50/50 dark:bg-slate-800/30 rounded-2xl border border-dashed border-slate-200 dark:border-slate-800">
            <div className="w-12 h-12 rounded-2xl bg-purple-50 dark:bg-purple-950 text-purple-500 flex items-center justify-center mx-auto mb-3">
              <FileText className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-black text-slate-700 dark:text-slate-200">
              No Draft Content Saved
            </h4>
            <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 font-medium">
              Create and save scripts in the Content Studio to access them here.
            </p>
            <button
              onClick={() => onNavigate("studio")}
              className="mt-4 px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition-all shadow-md cursor-pointer inline-flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4" /> Go to Content Studio
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {contentHistory.map((item) => (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/40 p-4 hover:border-purple-300 dark:hover:border-purple-700 transition-all shadow-sm flex flex-col justify-between gap-3"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="px-2 py-0.5 rounded-md bg-purple-100 dark:bg-purple-950 text-purple-700 dark:text-purple-300 text-[10px] font-black uppercase">
                      {item.format || "Reel Script"}
                    </span>
                    <span className="text-[10px] font-bold text-slate-400">
                      {item.createdAt ? new Date(item.createdAt).toLocaleDateString() : "Recent"}
                    </span>
                  </div>
                  <h4 className="text-xs font-black text-slate-800 dark:text-white line-clamp-1">
                    {item.topic || item.keyword || "Untitled Script"}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2 leading-relaxed font-medium">
                    {item.body || item.script || ""}
                  </p>
                </div>
                <div className="flex items-center gap-2 pt-2 border-t border-slate-200/50 dark:border-slate-700/50">
                  <button
                    onClick={() => {
                      if (onGoToStudio) {
                        onGoToStudio(item.body || item.script || item.topic);
                      } else {
                        onNavigate("studio");
                      }
                    }}
                    className="flex-1 py-2 px-3 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" /> Edit in Studio
                  </button>
                  <button
                    onClick={() => onNavigate("composer")}
                    className="py-2 px-3 rounded-xl bg-slate-100 dark:bg-slate-700 hover:bg-slate-200 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 text-xs font-bold transition-all cursor-pointer"
                  >
                    Compose
                  </button>
                </div>
              </div>
            ))}
          </div>
        )
      )}
    </div>
  );
}
