"use client";

import { useState, useMemo } from "react";
import {
  Target,
  CheckCircle2,
  Clock,
  AlertTriangle,
  RefreshCw,
  ExternalLink,
  Loader2,
  TrendingUp,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  Cell,
  LabelList,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from "recharts";
import { useAuth } from "@/lib/AuthContext";
import { useAccount } from "@/lib/AccountContext";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { formatCacheAge } from "@/lib/meta-cache";

const fmtInt = (n) => (n == null ? "—" : Math.round(n).toLocaleString());

const STATUS_BADGE = {
  achieved: {
    label: "Achieved",
    cls: "bg-emerald-100 text-emerald-800 border-emerald-200",
    bar: "#10B981",
  },
  "on-track": {
    label: "On Track",
    cls: "bg-amber-100 text-amber-800 border-amber-200",
    bar: "#F59E0B",
  },
  behind: {
    label: "Behind",
    cls: "bg-rose-100 text-rose-800 border-rose-200",
    bar: "#EF4444",
  },
  "no-data": {
    label: "Awaiting Data",
    cls: "bg-slate-100 text-slate-600 border-slate-200",
    bar: "#94A3B8",
  },
  qualitative: {
    label: "Qualitative Goal",
    cls: "bg-indigo-50 text-indigo-700 border-indigo-200",
    bar: "#6366F1",
  },
};

export default function TargetsDashboard() {
  const { isSuperAdmin, isSme } = useAuth();
  const { activeAccount } = useAccount();
  const [windowMode, setWindowMode] = useState("monthly"); // "weekly" | "monthly"
  const [brandFilter, setBrandFilter] = useState("all");

  const targetsQuery = useCachedMeta({
    accountId: activeAccount.id,
    cacheKey: "sme_targets_v1",
    ttlMs: 10 * 60 * 1000,
    fetcher: async (force, signal) => {
      const qs = force ? "?refresh=true" : "";
      const res = await fetch(`/api/targets${qs}`, { signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) throw new Error(data.error || "Failed to fetch targets");
      return data;
    },
    shouldCache: (d) => Boolean(d && d.ok && Array.isArray(d.rows)),
  });

  const rows = targetsQuery.data?.rows || [];
  const brands = targetsQuery.data?.brands || [];
  const sheetUrl = targetsQuery.data?.sheetUrl;

  const filteredRows = useMemo(() => {
    if (brandFilter === "all") return rows;
    return rows.filter((r) => r.brandKey === brandFilter);
  }, [rows, brandFilter]);

  const stats = useMemo(() => {
    let totalMeasured = 0;
    let achieved = 0;
    let onTrack = 0;
    let behind = 0;

    for (const r of filteredRows) {
      const prog = windowMode === "weekly" ? r.weeklyProgress : r.monthlyProgress;
      if (prog?.pct != null) {
        totalMeasured++;
        if (prog.status === "achieved") achieved++;
        else if (prog.status === "on-track") onTrack++;
        else if (prog.status === "behind") behind++;
      }
    }
    return { totalRows: filteredRows.length, totalMeasured, achieved, onTrack, behind };
  }, [filteredRows, windowMode]);

  const chartData = useMemo(() => {
    return filteredRows
      .map((r) => {
        const prog = windowMode === "weekly" ? r.weeklyProgress : r.monthlyProgress;
        if (prog?.targetMin == null || prog?.pct == null) return null;
        const labelMetric = r.metricLabel.replace(/FOLLOWERS\s+/i, "Followers ").trim();
        return {
          name: `${r.brandLabel} ${r.platform === "youtube" ? "YT" : "IG"} · ${labelMetric}`,
          pct: prog.pct,
          visualPct: Math.min(prog.pct, 150),
          valueLabel: `${prog.pct}% (${fmtInt(prog.actual)} / ${prog.targetDisplay})`,
          actual: prog.actual,
          target: prog.targetDisplay,
          statusLabel: STATUS_BADGE[prog.status]?.label || prog.status,
          color: STATUS_BADGE[prog.status]?.bar || "#94A3B8",
        };
      })
      .filter(Boolean);
  }, [filteredRows, windowMode]);

  const brandSummaries = useMemo(() => {
    const map = new Map();
    for (const r of filteredRows) {
      if (!map.has(r.brandKey)) {
        map.set(r.brandKey, {
          brandKey: r.brandKey,
          brandLabel: r.brandLabel,
          measured: 0,
          pctSum: 0,
          achieved: 0,
          behind: 0,
          total: 0,
        });
      }
      const b = map.get(r.brandKey);
      b.total++;
      const prog = windowMode === "weekly" ? r.weeklyProgress : r.monthlyProgress;
      if (prog?.pct != null) {
        b.measured++;
        b.pctSum += Math.min(prog.pct, 200);
        if (prog.status === "achieved") b.achieved++;
        if (prog.status === "behind") b.behind++;
      }
    }
    return Array.from(map.values()).map((b) => ({
      ...b,
      avgPct: b.measured > 0 ? Math.round((b.pctSum / b.measured) * 10) / 10 : null,
    }));
  }, [filteredRows, windowMode]);

  const groupedBrands = useMemo(() => {
    const groups = new Map();
    for (const r of filteredRows) {
      if (!groups.has(r.brandKey)) {
        const meta = brands.find((b) => b.brandKey === r.brandKey);
        groups.set(r.brandKey, {
          brandKey: r.brandKey,
          brandLabel: r.brandLabel,
          meta,
          rows: [],
        });
      }
      groups.get(r.brandKey).rows.push(r);
    }
    return Array.from(groups.values());
  }, [filteredRows, brands]);

  return (
    <div className="p-6 lg:p-10 max-w-6xl mx-auto space-y-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#0F2942] text-white flex items-center justify-center shadow-md">
            <Target className="w-6 h-6" />
          </div>
          <div>
            <h3 className="text-2xl font-black text-slate-900 dark:text-white tracking-tight">
              {isSuperAdmin
                ? "Target Achievement Dashboard"
                : isSme
                ? "SME Target Alignment"
                : "Target vs Achieved Audit"}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-semibold">
              Live Google Sheet benchmarks (`Target Dashboard`) aligned against Meta &amp; YouTube performance across CCIS, SkilliZee &amp; Lata Ma&apos;am
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/report"
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 text-xs font-bold border border-slate-200 transition-all"
          >
            Weekly Report
          </a>
          {sheetUrl && (
            <a
              href={sheetUrl}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-bold border border-emerald-200 transition-all"
            >
              <span>Target Sheet</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
          <button
            type="button"
            onClick={() => targetsQuery.refresh()}
            disabled={targetsQuery.refreshing}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F2942] hover:bg-[#163a5d] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${targetsQuery.refreshing ? "animate-spin" : ""}`} />
            <span>
              {targetsQuery.refreshing
                ? "Syncing Sheet..."
                : targetsQuery.fetchedAt
                ? `Synced ${formatCacheAge(targetsQuery.fetchedAt)}`
                : "Sync Sheet"}
            </span>
          </button>
        </div>
      </div>

      {/* Filters & Window Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-1 rounded-2xl w-fit">
          {[
            { id: "all", label: "All Brands" },
            ...Array.from(new Set(rows.map((r) => r.brandKey))).map((key) => ({
              id: key,
              label: rows.find((r) => r.brandKey === key)?.brandLabel || key,
            })),
          ].map((b) => (
            <button
              key={b.id}
              type="button"
              onClick={() => setBrandFilter(b.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                brandFilter === b.id
                  ? "bg-[#0F2942] text-white shadow-sm"
                  : "text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>

        <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-2xl w-fit">
          {[
            { id: "weekly", label: "Weekly Targets (7d)" },
            { id: "monthly", label: "Monthly Targets (28d)" },
          ].map((w) => (
            <button
              key={w.id}
              type="button"
              onClick={() => setWindowMode(w.id)}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                windowMode === w.id
                  ? "bg-white dark:bg-slate-700 text-[#0F2942] dark:text-white shadow-sm"
                  : "text-slate-500"
              }`}
            >
              {w.label}
            </button>
          ))}
        </div>
      </div>

      {targetsQuery.loading && (
        <div className="flex items-center justify-center py-20 gap-3">
          <Loader2 className="w-7 h-7 animate-spin text-indigo-600" />
          <span className="text-sm font-bold text-slate-500">Aligning live metrics with SME Target Sheet...</span>
        </div>
      )}

      {!targetsQuery.loading && targetsQuery.error && (
        <div className="bg-rose-50 border border-rose-200 rounded-3xl p-6 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-black text-rose-800">Unable to load Target Sheet</p>
            <p className="text-xs text-rose-600 mt-0.5">{targetsQuery.error}</p>
          </div>
        </div>
      )}

      {!targetsQuery.loading && rows.length > 0 && (
        <>
          {/* 4 Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Total KPI Goals</span>
                <Target className="w-4 h-4 text-indigo-600" />
              </div>
              <p className="text-2xl font-black text-slate-900 dark:text-white">{stats.totalRows}</p>
              <p className="text-[11px] text-slate-500 mt-1">{stats.totalMeasured} with live numeric attainment</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Achieved (100%+)</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              </div>
              <p className="text-2xl font-black text-emerald-600">{stats.achieved}</p>
              <p className="text-[11px] text-slate-500 mt-1">Meeting {windowMode} sheet benchmark</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">On Track (70–99%)</span>
                <TrendingUp className="w-4 h-4 text-amber-600" />
              </div>
              <p className="text-2xl font-black text-amber-600">{stats.onTrack}</p>
              <p className="text-[11px] text-slate-500 mt-1">Close to target pacing</p>
            </div>

            <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 rounded-3xl shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Needs Attention (&lt;70%)</span>
                <Clock className="w-4 h-4 text-rose-600" />
              </div>
              <p className="text-2xl font-black text-rose-600">{stats.behind}</p>
              <p className="text-[11px] text-slate-500 mt-1">Below {windowMode} target run-rate</p>
            </div>
          </div>

          {/* Graphical Attainment Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Left: Clean Horizontal Progress Bars for Measured Metrics */}
            <div className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-black text-slate-900 dark:text-white">
                    Live KPI Attainment ({windowMode === "weekly" ? "Weekly" : "Monthly"})
                  </h4>
                  <p className="text-xs text-slate-400 font-medium">
                    Showing {chartData.length} active measured KPIs vs 100% sheet goal (unlinked brands listed in tables below)
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[10px] font-bold text-slate-500 shrink-0">
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> 100%+ Achieved</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> 70–99% On Track</span>
                  <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-rose-500" /> &lt;70% Behind</span>
                </div>
              </div>

              {chartData.length > 0 ? (
                <div
                  className="w-full min-w-0"
                  style={{ height: Math.max(200, chartData.length * 46 + 40) }}
                >
                  <ResponsiveContainer width="100%" height={Math.max(200, chartData.length * 46 + 40)}>
                    <BarChart
                      layout="vertical"
                      data={chartData}
                      margin={{ top: 8, right: 130, left: 10, bottom: 8 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#E2E8F0" />
                      <XAxis
                        type="number"
                        domain={[0, 150]}
                        tick={{ fontSize: 10, fill: "#94a3b8" }}
                        unit="%"
                      />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={175}
                        tick={{ fontSize: 11, fontWeight: 700, fill: "#334155" }}
                        axisLine={false}
                        tickLine={false}
                      />
                      <ReferenceLine x={100} stroke="#10B981" strokeWidth={2} strokeDasharray="4 4" />
                      <Tooltip
                        content={({ active, payload }) => {
                          if (!active || !payload?.length) return null;
                          const item = payload[0].payload;
                          return (
                            <div className="bg-slate-900 text-white p-3 rounded-2xl shadow-xl border border-slate-800 text-xs space-y-1">
                              <p className="font-black text-slate-200">{item.name}</p>
                              <p className="font-bold">
                                Achieved: <span className="text-emerald-400">{fmtInt(item.actual)}</span> / Target: <span className="text-slate-300">{item.target}</span>
                              </p>
                              <p className="text-[11px] font-black" style={{ color: item.color }}>
                                {item.pct}% · {item.statusLabel}
                              </p>
                            </div>
                          );
                        }}
                      />
                      <Bar dataKey="visualPct" radius={[0, 10, 10, 0]} barSize={24}>
                        {chartData.map((entry, idx) => (
                          <Cell key={`t-${idx}`} fill={entry.color} />
                        ))}
                        <LabelList
                          dataKey="valueLabel"
                          position="right"
                          style={{ fontSize: 11, fontWeight: 700, fill: "#475569" }}
                        />
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <div className="py-12 text-center text-xs font-bold text-slate-400">
                  No numeric targets have live channel data in this window yet.
                </div>
              )}
            </div>

            {/* Right: Brand-Level Attainment Overview */}
            <div className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm flex flex-col justify-between gap-4">
              <div>
                <h4 className="text-sm font-black text-slate-900 dark:text-white">
                  Brand Attainment Summary
                </h4>
                <p className="text-xs text-slate-400 font-medium mt-0.5">
                  Average target completion by brand ({windowMode})
                </p>
              </div>
              <div className="space-y-3 flex-1">
                {brandSummaries.map((b) => {
                  const pct = b.avgPct ?? 0;
                  const barColor =
                    b.avgPct == null
                      ? "bg-slate-300"
                      : pct >= 100
                      ? "bg-emerald-500"
                      : pct >= 70
                      ? "bg-amber-500"
                      : "bg-rose-500";
                  return (
                    <div key={b.brandKey} className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-100 dark:border-slate-700/60 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-black text-slate-800 dark:text-white">{b.brandLabel}</span>
                        <span className="font-mono font-black text-slate-700 dark:text-slate-200">
                          {b.avgPct != null ? `${b.avgPct}%` : "Awaiting Setup"}
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-bold text-slate-400">
                        <span>{b.measured}/{b.total} metrics live</span>
                        <span>{b.achieved} achieved · {b.behind} behind</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Brand-by-Brand Tabular Target Scorecards */}
          <div className="space-y-6">
            {groupedBrands.map((group) => (
              <div
                key={group.brandKey}
                className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-3xl shadow-sm overflow-hidden"
              >
                <div className="px-6 py-4 bg-slate-50/80 dark:bg-slate-800/50 border-b border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <h4 className="text-base font-black text-slate-900 dark:text-white">{group.brandLabel}</h4>
                    {!group.meta?.account ? (
                      <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-black uppercase">
                        Account Not Added Yet (Add in Admin → Accounts)
                      </span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${group.meta.connectedMeta ? "bg-emerald-100 text-emerald-700" : "bg-slate-200 text-slate-600"}`}>
                          {group.meta.connectedMeta ? "Meta Live" : "Meta Pending"}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${group.meta.connectedYtV2 ? "bg-red-100 text-red-700" : group.meta.connectedYtV3 ? "bg-amber-100 text-amber-700" : "bg-slate-200 text-slate-600"}`}>
                          {group.meta.connectedYtV2 ? "YouTube v2 Live" : group.meta.connectedYtV3 ? "YouTube v3 Only" : "YT Pending"}
                        </span>
                      </div>
                    )}
                  </div>
                  <span className="text-[11px] font-bold text-slate-400">
                    {group.rows.length} metrics tracked
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-100 dark:border-slate-800 text-[10px] font-black text-slate-400 uppercase tracking-wider">
                        <th className="py-3 px-5">Platform &amp; Metric</th>
                        <th className="py-3 px-3 text-right">{windowMode === "weekly" ? "Weekly Target" : "Monthly Target"}</th>
                        <th className="py-3 px-3 text-right">Live Achieved</th>
                        <th className="py-3 px-3 text-right">Sheet Avg</th>
                        <th className="py-3 px-4">Progress</th>
                        <th className="py-3 px-3">3M / Year-End</th>
                        <th className="py-3 px-5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {group.rows.map((r) => {
                        const prog = windowMode === "weekly" ? r.weeklyProgress : r.monthlyProgress;
                        const sheetAvg = windowMode === "weekly" ? r.sheetReportedWeekly : r.sheetReportedMonthly;
                        const badge = STATUS_BADGE[prog.status] || STATUS_BADGE["no-data"];
                        return (
                          <tr key={r.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30">
                            <td className="py-3.5 px-5">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded text-[9px] font-black uppercase ${
                                    r.platform === "youtube"
                                      ? "bg-red-100 text-red-700"
                                      : "bg-pink-100 text-pink-700"
                                  }`}
                                >
                                  {r.platform === "youtube" ? "YT" : "IG"}
                                </span>
                                <div>
                                  <p className="font-bold text-slate-800 dark:text-slate-100">{r.metricLabel}</p>
                                  <p className="text-[10px] text-slate-400">{r.source}</p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono font-bold text-slate-800 dark:text-slate-200">
                              {prog.targetDisplay || "—"}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono font-black text-slate-900 dark:text-white">
                              {prog.actual != null ? fmtInt(prog.actual) : "—"}
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-slate-500">
                              {sheetAvg != null ? fmtInt(sheetAvg) : "—"}
                            </td>
                            <td className="py-3.5 px-4 min-w-[130px]">
                              {prog.pct != null ? (
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between text-[10px] font-black">
                                    <span>{prog.pct}%</span>
                                  </div>
                                  <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                    <div
                                      className="h-full rounded-full transition-all"
                                      style={{
                                        width: `${Math.min(100, prog.pct)}%`,
                                        backgroundColor: badge.bar,
                                      }}
                                    />
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[11px] text-slate-400">—</span>
                              )}
                            </td>
                            <td className="py-3.5 px-3 text-[11px] text-slate-500 max-w-[180px]">
                              {r.quarter?.display && <div>3M: <strong className="text-slate-700 dark:text-slate-300">{r.quarter.display}</strong></div>}
                              {r.yearEnd?.display && <div className="truncate" title={r.yearEnd.display}>YE: {r.yearEnd.display}</div>}
                            </td>
                            <td className="py-3.5 px-5 text-right">
                              <span className={`inline-block px-2.5 py-0.5 rounded-full border text-[10px] font-black uppercase ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
