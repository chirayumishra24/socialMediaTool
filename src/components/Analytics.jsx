"use client";

import { useState } from "react";
import { BarChart as BarChartIcon, Search, MousePointerClick, Clapperboard, Rocket, TrendingUp, Users, Clock, Globe, Hash, Eye, ShieldAlert, Loader2, Film, Images, Image as ImageIcon, MapPin, Activity, RefreshCw } from "lucide-react";
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell, PieChart, Pie } from "recharts";
import { useContentHistory, usePerformanceInsights, useResearchHistory, useStats } from "@/lib/storage";
import { useAccount } from "@/lib/AccountContext";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { DEEP_INSIGHTS_CACHE_TTL_MS, formatCacheAge } from "@/lib/meta-cache";
import MetaDashboard from "./MetaDashboard";

// Breakdown rows are stored as [{ name, count }] — Firestore cannot hold an
// array of [name, count] tuples. Accept either so older snapshots still render.
function toBreakdownRows(list) {
  return (list || []).map((row) =>
    Array.isArray(row)
      ? { name: row[0], count: Number(row[1]) || 0 }
      : { name: row?.name ?? "", count: Number(row?.count) || 0 }
  );
}

export default function Analytics() {
  const { activeAccount } = useAccount();
  const [activeTab, setActiveTab] = useState("pipeline"); // pipeline, meta, deep
  const stats = useStats(activeAccount?.storagePrefix);
  const content = useContentHistory(activeAccount?.storagePrefix);
  const research = useResearchHistory(activeAccount?.storagePrefix);
  const performance = usePerformanceInsights(activeAccount?.storagePrefix);

  const deepQuery = useCachedMeta({
    accountId: activeAccount?.id,
    cacheKey: "deep:days_28",
    ttlMs: DEEP_INSIGHTS_CACHE_TTL_MS,
    enabled: activeTab === "deep" && Boolean(activeAccount?.id),
    fetcher: async (force, signal) => {
      const qs = force ? "&refresh=true" : "";
      const res = await fetch(
        `/api/meta/insights/deep?period=days_28&accountId=${encodeURIComponent(activeAccount.id)}${qs}`,
        { signal }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `Request failed (${res.status})`);
      return data;
    },
    shouldCache: (d) => Boolean(d && d.ok && (d.posts?.length || Object.keys(d.accountInsights || {}).length)),
  });

  if (!stats) return <div className="p-20 text-center text-txt-muted animate-pulse">Initializing Executive Dashboard...</div>;

  const colors = ["#EF4444", "#E1306C", "#1DA1F2", "#0A66C2", "#8B5CF6"];
  const platformData = performance.platformPerformance.map((item, index) => ({
    name: item.platform,
    value: item.totalClicks,
    color: colors[index % colors.length],
  })).filter((item) => item.value > 0);

  const velocityData = [
    { stage: "Research", count: stats.totalResearch },
    { stage: "Approved", count: stats.approved },
    { stage: "Published", count: stats.published },
  ];
  const tagData = performance.topTags.slice(0, 6).map((item) => ({
    tag: item.tag,
    clicks: item.totalClicks,
    posts: item.posts,
  }));

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-8 animate-fade-in">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border pb-6">
        <div>
          <h3 className="text-2xl font-bold text-txt tracking-tight flex items-center gap-2">
            <BarChartIcon className="w-6 h-6 text-primary" strokeWidth={2.5} /> Executive Intelligence
          </h3>
          <p className="text-sm text-txt-muted font-medium">Measuring impact and pipeline health across the educational ecosystem.</p>
        </div>
        <div className="flex items-center gap-2 bg-slate-100 p-1.5 rounded-2xl">
          <button
            onClick={() => setActiveTab("pipeline")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === "pipeline" ? "bg-white text-txt shadow-sm" : "text-txt-muted hover:text-txt"
            }`}
          >
            Pipeline Velocity
          </button>
          <button
            onClick={() => setActiveTab("meta")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === "meta" ? "bg-white text-txt shadow-sm" : "text-txt-muted hover:text-txt"
            }`}
          >
            Meta Insights
          </button>
          <button
            onClick={() => setActiveTab("deep")}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              activeTab === "deep" ? "bg-white text-txt shadow-sm" : "text-txt-muted hover:text-txt"
            }`}
          >
            Deep Insights
          </button>
        </div>
      </div>

      {activeTab === "deep" ? (
        <DeepInsightsPanel
          data={deepQuery.data}
          error={deepQuery.error}
          loading={deepQuery.loading}
          refreshing={deepQuery.refreshing}
          fetchedAt={deepQuery.fetchedAt}
          onRefresh={deepQuery.refresh}
        />
      ) : activeTab === "meta" ? (
        <MetaDashboard />
      ) : (
        <>
          {/* Hero Stats */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <AnalyticCard icon={<Search className="w-5 h-5" />} label="R&D Cycles" value={stats.totalResearch} color="text-accent" />
            <AnalyticCard icon={<MousePointerClick className="w-5 h-5" />} label="Tracked Clicks" value={stats.totalClicks || 0} color="text-success" />
            <AnalyticCard icon={<Eye className="w-5 h-5" />} label="Tracked Views" value={stats.totalViews || 0} color="text-warning" />
            <AnalyticCard icon={<Rocket className="w-5 h-5" />} label="Avg CTR" value={`${performance.totals.avgCtr || 0}%`} color="text-primary" />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Pipeline Chart */}
            <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm">
              <div className="flex items-center justify-between mb-8">
                <h4 className="text-sm font-bold text-txt flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-success" /> Pipeline Velocity
                </h4>
                <span className="text-[10px] font-bold text-txt-muted uppercase tracking-widest">Conversion Flow</span>
              </div>
              <div className="h-[240px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={velocityData}>
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                    <XAxis dataKey="stage" axisLine={false} tickLine={false} tick={{fontSize: 10, fontWeight: 600, fill: 'var(--txt-muted)'}} dy={10} />
                    <Tooltip 
                      contentStyle={{backgroundColor: 'var(--bg-card)', borderColor: 'var(--border)', borderRadius: '12px', fontSize: '12px', fontWeight: 'bold'}}
                      cursor={{fill: 'var(--bg-elevated)', opacity: 0.4}}
                    />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                      {velocityData.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={index === 2 ? 'var(--primary)' : index === 1 ? 'var(--success)' : 'var(--accent)'} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Platform Pie */}
            <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm">
              <div className="flex items-center justify-between mb-8">
                <h4 className="text-sm font-bold text-txt flex items-center gap-2">
                  <Globe className="w-4 h-4 text-primary" /> Clicks by Platform
                </h4>
                <span className="text-[10px] font-bold text-txt-muted uppercase tracking-widest">Tracked Posts</span>
              </div>
              <div className="h-[240px] w-full flex items-center">
                <div className="flex-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={platformData}
                        innerRadius={60}
                        outerRadius={80}
                        paddingAngle={5}
                        dataKey="value"
                      >
                        {platformData.map((entry, index) => (
                          <Cell key={`cell-${index}`} fill={entry.color} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex-1 space-y-3 pl-6">
                  {platformData.length > 0 ? platformData.map((d, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full" style={{backgroundColor: d.color}} />
                      <span className="text-xs font-bold text-txt">{d.name}</span>
                      <span className="text-[10px] font-medium text-txt-muted ml-auto">{d.value} clicks</span>
                    </div>
                  )) : (
                    <div className="text-[10px] text-txt-muted font-bold">No click data tracked yet.</div>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm">
              <div className="flex items-center justify-between mb-8">
                <h4 className="text-sm font-bold text-txt flex items-center gap-2">
                  <Hash className="w-4 h-4 text-accent" /> Tag Lift
                </h4>
                <span className="text-[10px] font-bold text-txt-muted uppercase tracking-widest">Posts using each tag</span>
              </div>
              <div className="h-[260px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={tagData} layout="vertical" margin={{ left: 10, right: 10 }}>
                    <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="var(--border)" />
                    <XAxis type="number" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: "var(--txt-muted)" }} />
                    <YAxis type="category" dataKey="tag" width={120} axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: "var(--txt-muted)" }} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "var(--bg-card)", borderColor: "var(--border)", borderRadius: "12px", fontSize: "12px", fontWeight: "bold" }}
                      formatter={(value, _name, props) => [`${value} clicks`, `${props.payload.posts} post(s)`]}
                    />
                    <Bar dataKey="clicks" fill="var(--accent)" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-txt flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-success" /> Top Performing Posts
                </h4>
                <span className="text-[10px] font-bold text-txt-muted uppercase tracking-widest">Learning inputs</span>
              </div>
              <div className="space-y-3">
                {performance.topContent.length > 0 ? performance.topContent.map((item) => (
                  <div key={item.id} className="p-4 rounded-xl bg-bg-elevated/30 border border-border">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-sm font-bold text-txt">{item.keyword}</p>
                        <p className="text-[10px] font-bold text-txt-muted uppercase tracking-widest mt-1">{item.format}</p>
                      </div>
                      {item.publishedUrl && (
                        <a href={item.publishedUrl} target="_blank" rel="noreferrer" className="text-[10px] font-black text-primary uppercase tracking-widest hover:underline">
                          Open
                        </a>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-3 mt-4">
                      <MiniMetric label="Views" value={item.views} />
                      <MiniMetric label="Clicks" value={item.clicks} />
                      <MiniMetric label="CTR" value={`${item.ctr}%`} />
                    </div>
                    <div className="flex flex-wrap gap-2 mt-4">
                      {item.tags.map((tag) => (
                        <span key={tag} className="px-2.5 py-1 rounded-lg text-[9px] font-black bg-primary/5 text-primary border border-primary/10">
                          {tag}
                        </span>
                      ))}
                    </div>
                  </div>
                )) : (
                  <div className="p-6 rounded-xl border border-dashed border-border text-center text-sm text-txt-muted">
                    No tracked published posts yet.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Recent Activity Table */}
          <div className="rounded-2xl bg-bg-card border border-border overflow-hidden shadow-sm">
            <div className="p-6 border-b border-border flex items-center justify-between bg-bg-elevated/30">
              <h4 className="text-sm font-bold text-txt">Recent Activity Stream</h4>
              <button className="text-[10px] font-bold text-primary uppercase tracking-widest hover:underline cursor-pointer">Export Report</button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border bg-bg-elevated/10">
                    <th className="px-6 py-4 text-[10px] font-bold text-txt-muted uppercase tracking-widest">Source / Topic</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-txt-muted uppercase tracking-widest">Stage</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-txt-muted uppercase tracking-widest">Date</th>
                    <th className="px-6 py-4 text-[10px] font-bold text-txt-muted uppercase tracking-widest text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50">
                  {[...research.slice(0, 5).map((r) => ({ ...r, type: "research" })), ...content.slice(0, 5).map((c) => ({ ...c, type: "content" }))]
                    .sort((a, b) => new Date(b.savedAt) - new Date(a.savedAt))
                    .slice(0, 8)
                    .map((item, i) => (
                      <tr key={i} className="hover:bg-bg-elevated/20 transition-colors group">
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-bg-elevated border border-border flex items-center justify-center group-hover:border-primary/30 transition-colors">
                              {item.type === "research" ? <Search className="w-4 h-4 text-accent" /> : <Clapperboard className="w-4 h-4 text-warning" />}
                            </div>
                            <div className="max-w-[200px]">
                              <p className="text-xs font-bold text-txt truncate">{item.keyword || item.metadata?.keyword || "Untitled Project"}</p>
                              <p className="text-[10px] text-txt-muted capitalize">{item.type} Strategy</p>
                            </div>
                          </div>
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center gap-2">
                            <Clock className="w-3 h-3 text-txt-muted" />
                            <span className="text-[10px] font-bold text-txt-secondary">{item.metadata?.format || item.depth || "Standard"}</span>
                          </div>
                        </td>
                        <td className="px-6 py-4 text-[10px] font-medium text-txt-muted">
                          {new Date(item.savedAt).toLocaleDateString()}
                        </td>
                        <td className="px-6 py-4 text-right">
                          <span className={`inline-flex px-2 py-0.5 rounded-full text-[9px] font-bold tracking-tight ${
                            item.status === "approved" ? "bg-success/10 text-success" : 
                            item.status === "published" ? "bg-primary/10 text-primary" : 
                            "bg-bg-elevated text-txt-muted border border-border/50"
                          }`}>
                            {item.status || "draft"}
                          </span>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function AnalyticCard({ icon, label, value, color }) {
  return (
    <div className="p-6 rounded-2xl bg-bg-card border border-border group hover:border-primary/20 transition-all shadow-sm">
      <div className={`mb-3 w-10 h-10 rounded-xl bg-bg-elevated flex items-center justify-center ${color} group-hover:scale-110 transition-transform`}>{icon}</div>
      <p className="text-3xl font-bold text-txt tracking-tight">{value}</p>
      <p className="text-[11px] font-bold text-txt-muted uppercase tracking-widest mt-1">{label}</p>
    </div>
  );
}

function MiniMetric({ label, value }) {
  return (
    <div className="p-3 rounded-lg bg-white border border-border/60">
      <p className="text-[9px] font-black text-txt-muted uppercase tracking-wider">{label}</p>
      <p className="text-sm font-black text-txt mt-1">{value}</p>
    </div>
  );
}

function DeepInsightsPanel({ data, error, loading, refreshing, fetchedAt, onRefresh }) {
  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
        <p className="text-sm text-txt-muted font-bold">Fetching deep insights from Meta...</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="text-center py-16 text-txt-muted">
        <Activity className="w-12 h-12 mx-auto mb-4 opacity-30" />
        <p className="font-bold">Deep Insights Unavailable</p>
        <p className="text-sm mt-1">{error || "Connect your Meta account to unlock deep analytics."}</p>
      </div>
    );
  }

  const snapshot = data.snapshot || {};
  const account = snapshot.account || {};
  const cb = snapshot.contentBreakdown || {};
  const heatmap = data.heatmap || {};
  const trends = data.trends || {};

  const formatData = [
    { name: "Reels", reach: cb.reels?.avgReach || 0, engagement: cb.reels?.avgEngagement || 0, saves: cb.reels?.avgSaves || 0, count: cb.reels?.count || 0, icon: Film, color: "#8B5CF6" },
    { name: "Carousels", reach: cb.carousels?.avgReach || 0, engagement: cb.carousels?.avgEngagement || 0, saves: cb.carousels?.avgSaves || 0, count: cb.carousels?.count || 0, icon: Images, color: "#3B82F6" },
    { name: "Static", reach: cb.static?.avgReach || 0, engagement: cb.static?.avgEngagement || 0, saves: cb.static?.avgSaves || 0, count: cb.static?.count || 0, icon: ImageIcon, color: "#F59E0B" },
  ];

  const accountCards = [
    { label: "28-Day Reach", value: (account.reach_28d || 0).toLocaleString(), icon: <Eye className="w-5 h-5" />, trend: trends.direction?.reach },
    { label: "28-Day Views", value: account.views_28d == null ? "—" : account.views_28d.toLocaleString(), icon: <TrendingUp className="w-5 h-5" />, trend: trends.direction?.views },
    { label: "Profile Views (7d)", value: (account.profileViews_7d || 0).toLocaleString(), icon: <Users className="w-5 h-5" />, trend: trends.direction?.profileViews },
    { label: "Website Clicks (7d)", value: (account.websiteClicks_7d || 0).toLocaleString(), icon: <Globe className="w-5 h-5" />, trend: trends.direction?.websiteClicks },
  ];

  const HOURS = Array.from({ length: 24 }, (_, i) => i);
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-end gap-2">
        {fetchedAt && (
          <span className="text-[11px] font-bold text-txt-muted">
            Synced {formatCacheAge(fetchedAt)}
          </span>
        )}
        <button
          onClick={onRefresh}
          disabled={refreshing}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-bg-card border border-border text-xs font-bold text-txt-secondary hover:bg-bg-elevated transition-all cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "Syncing..." : "Refresh Deep Insights"}
        </button>
      </div>
      {/* Account Metrics Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {accountCards.map((card) => (
          <div key={card.label} className="p-5 rounded-2xl bg-bg-card border border-border shadow-sm group hover:border-primary/20 transition-all">
            <div className="flex items-center justify-between mb-3">
              <div className="w-10 h-10 rounded-xl bg-bg-elevated flex items-center justify-center text-primary group-hover:scale-110 transition-transform">
                {card.icon}
              </div>
              {card.trend && (
                <span className={`text-[10px] font-black px-2 py-0.5 rounded-lg ${
                  card.trend === "up" ? "bg-emerald-50 text-emerald-600" :
                  card.trend === "down" ? "bg-rose-50 text-rose-600" :
                  "bg-slate-50 text-slate-500"
                }`}>
                  {card.trend === "up" ? "↑" : card.trend === "down" ? "↓" : "—"}
                </span>
              )}
            </div>
            <p className="text-2xl font-black text-txt tracking-tight">{card.value}</p>
            <p className="text-[10px] font-bold text-txt-muted uppercase tracking-widest mt-1">{card.label}</p>
          </div>
        ))}
      </div>

      {/* Format Comparison */}
      <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm">
        <h4 className="text-sm font-black text-txt mb-5 flex items-center gap-2">
          <Clapperboard className="w-4 h-4 text-primary" /> Format Performance Comparison
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {formatData.map((f) => {
            const FIcon = f.icon;
            return (
              <div key={f.name} className="rounded-2xl border border-border p-5 bg-white hover:shadow-md transition-all">
                <div className="flex items-center gap-3 mb-4">
                  <div className="w-9 h-9 rounded-xl flex items-center justify-center" style={{ backgroundColor: f.color + "15", color: f.color }}>
                    <FIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="text-sm font-black text-txt">{f.name}</p>
                    <p className="text-[10px] text-txt-muted font-bold">{f.count} posts analyzed</p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <p className="text-[9px] font-black text-txt-muted uppercase">Avg Reach</p>
                    <p className="text-base font-black text-txt">{f.reach.toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-[9px] font-black text-txt-muted uppercase">Avg Eng.</p>
                    <p className="text-base font-black text-txt">{f.engagement.toLocaleString()}</p>
                  </div>
                  <div>
                    <p className="text-[9px] font-black text-txt-muted uppercase">Avg Saves</p>
                    <p className="text-base font-black text-txt">{f.saves.toLocaleString()}</p>
                  </div>
                </div>
                {/* Reach bar visualization */}
                <div className="mt-3 h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, (f.reach / Math.max(...formatData.map((d) => d.reach), 1)) * 100)}%`,
                      backgroundColor: f.color,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Optimal Posting Heatmap */}
      {heatmap.available && (
        <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm">
          <h4 className="text-sm font-black text-txt mb-2 flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" /> Optimal Posting Heatmap
          </h4>
          <p className="text-[11px] text-txt-muted mb-5">
            Best hours: <span className="font-bold text-primary">{(heatmap.bestHours || []).map((h) => `${h}:00`).join(", ")}</span>
            {" · "}Best days: <span className="font-bold text-primary">{(heatmap.bestDays || []).join(", ")}</span>
          </p>
          <div className="overflow-x-auto">
            <div className="min-w-[700px]">
              {/* Hour labels */}
              <div className="flex mb-1 ml-10">
                {HOURS.filter((h) => h % 3 === 0).map((h) => (
                  <div key={h} className="flex-1 text-[9px] text-txt-muted font-bold text-center">{h}:00</div>
                ))}
              </div>
              {/* Grid */}
              {WEEKDAYS.map((day, dayIdx) => (
                <div key={day} className="flex items-center gap-1 mb-0.5">
                  <span className="w-9 text-[10px] font-bold text-txt-muted text-right pr-1">{day}</span>
                  <div className="flex flex-1 gap-[1px]">
                    {HOURS.map((hour) => {
                      const value = heatmap.heatmap?.[dayIdx]?.[hour] || 0;
                      const maxVal = Math.max(...(heatmap.heatmap || []).flat(), 1);
                      const intensity = value / maxVal;
                      const isBest = (heatmap.bestHours || []).includes(hour) && (heatmap.bestDays || []).includes(WEEKDAYS[dayIdx]);

                      return (
                        <div
                          key={hour}
                          className={`flex-1 h-5 rounded-[3px] transition-all ${isBest ? "ring-1 ring-primary ring-offset-1" : ""}`}
                          style={{
                            backgroundColor: `rgba(124, 58, 237, ${Math.max(0.05, intensity)})`,
                          }}
                          title={`${day} ${hour}:00 — ${value} active followers`}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Audience Demographics */}
      {snapshot.audienceDemographics && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Top Cities */}
          <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm">
            <h4 className="text-sm font-black text-txt mb-4 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-primary" /> Top Cities
            </h4>
            <div className="space-y-2.5">
              {toBreakdownRows(snapshot.audienceDemographics.topCities).slice(0, 8).map(({ name: city, count }, i, rows) => {
                const maxCount = rows[0]?.count || 1;
                return (
                  <div key={city} className="flex items-center gap-3">
                    <span className="text-xs font-bold text-txt w-32 truncate">{city}</span>
                    <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-violet-500 to-indigo-500"
                        style={{ width: `${(count / maxCount) * 100}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-bold text-txt-muted w-10 text-right">{count}</span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Top Countries */}
          <div className="rounded-2xl bg-bg-card border border-border p-6 shadow-sm">
            <h4 className="text-sm font-black text-txt mb-4 flex items-center gap-2">
              <Globe className="w-4 h-4 text-primary" /> Top Countries
            </h4>
            <div className="space-y-2.5">
              {toBreakdownRows(snapshot.audienceDemographics.topCountries).slice(0, 8).map(({ name: country, count }, i, rows) => {
                const maxCount = rows[0]?.count || 1;
                return (
                  <div key={country} className="flex items-center gap-3">
                    <span className="text-xs font-bold text-txt w-32 truncate">{country}</span>
                    <div className="flex-1 h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-500 to-cyan-500"
                        style={{ width: `${(count / maxCount) * 100}%` }}
                      />
                    </div>
                    <span className="text-[10px] font-bold text-txt-muted w-10 text-right">{count}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Trends Summary */}
      {trends.available && (
        <div className="rounded-2xl bg-gradient-to-br from-violet-50 to-indigo-50 border border-violet-100 p-6">
          <h4 className="text-sm font-black text-violet-800 mb-2 flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-violet-600" /> Week-over-Week Trends
          </h4>
          <p className="text-xs text-violet-600 font-medium">{trends.summary}</p>
        </div>
      )}
    </div>
  );
}
