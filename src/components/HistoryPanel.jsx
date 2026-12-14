"use client";

import { useState } from "react";
import { History, Download } from "lucide-react";
import {
  ResponsiveContainer,
  LineChart,
  Line,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import { useCachedMeta } from "@/lib/useCachedMeta";
import { exportToXlsx } from "@/lib/export/excel-exporter";
import { HISTORY_RANGES, buildHistorySheet } from "@/lib/meta/history-utils";

const fmtInt = (n) => (typeof n === "number" && Number.isFinite(n) ? Math.round(n).toLocaleString() : "—");

const METRICS = {
  instagram: [
    { id: "followers", label: "Followers", pick: (r) => r.followers },
    { id: "views", label: "Daily views", pick: (r) => r.metrics?.views },
    { id: "reach", label: "Daily reach", pick: (r) => r.metrics?.reach },
    { id: "profile_views", label: "Profile visits", pick: (r) => r.metrics?.profile_views },
    { id: "total_interactions", label: "Interactions", pick: (r) => r.metrics?.total_interactions },
  ],
  youtube: [
    { id: "subscribers", label: "Subscribers", pick: (r) => r.subscribers },
    { id: "totalViews", label: "Total views", pick: (r) => r.totalViews },
    { id: "totalViewsChange", label: "Daily view gain", pick: (r) => r.totalViewsChange },
    { id: "subscribersChange", label: "Daily subscriber change", pick: (r) => r.subscribersChange },
  ],
};

/**
 * Long-term daily history saved by the daily snapshot job (one point per UTC
 * day). Days the job did not run, or values Meta/YouTube refused, are gaps —
 * never zeros.
 */
export default function HistoryPanel({ accountId, accountName, platform = "instagram" }) {
  const [days, setDays] = useState(90);
  const metrics = METRICS[platform] || METRICS.instagram;
  const [metricId, setMetricId] = useState(metrics[0].id);
  const metric = metrics.find((m) => m.id === metricId) || metrics[0];
  const accent = platform === "youtube" ? "#dc2626" : "#c026d3";

  const query = useCachedMeta({
    accountId,
    cacheKey: `history_${platform}_${days}`,
    enabled: Boolean(accountId),
    fetcher: async (force, signal) => {
      const params = new URLSearchParams({ accountId, platform, days: String(days) });
      const res = await fetch(`/api/analytics/history?${params.toString()}`, { signal });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.error || "Failed to load history");
      return json;
    },
  });

  const series = Array.isArray(query.data?.series) ? query.data.series : [];
  const chartData = series.map((r) => {
    const v = metric.pick(r);
    return { date: r.date, value: typeof v === "number" && Number.isFinite(v) ? v : null };
  });
  const hasPoints = chartData.some((p) => p.value != null);

  const handleExport = () => {
    const slug = String(accountName || accountId || "account").toLowerCase().replace(/[^a-z0-9]+/g, "_");
    exportToXlsx(`${slug}_${platform}_history_${days}d`, [buildHistorySheet(platform, series)]);
  };

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-6 rounded-3xl shadow-sm space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-slate-500" />
          <h5 className="text-sm font-black text-slate-900 dark:text-white">Long-term history</h5>
          <span className="text-[11px] text-slate-500">{series.length} day{series.length === 1 ? "" : "s"} saved</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            {HISTORY_RANGES.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDays(d)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer ${days === d ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-sm" : "text-slate-500"}`}
              >
                {d}d
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={handleExport}
            disabled={!series.length}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5" /> Export history
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {metrics.map((m) => (
          <button
            key={m.id}
            type="button"
            onClick={() => setMetricId(m.id)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${metricId === m.id ? "border-slate-900 dark:border-white text-slate-900 dark:text-white" : "border-slate-200 dark:border-slate-700 text-slate-500"}`}
          >
            {m.label}
          </button>
        ))}
      </div>

      {query.error && !series.length ? (
        <p className="text-xs text-rose-600">{String(query.error)}</p>
      ) : !hasPoints ? (
        <p className="text-xs text-slate-500 py-6 text-center">
          {query.loading
            ? "Loading history…"
            : "No history saved yet for this metric. The daily snapshot adds one point per day once it is enabled in the Google Sheet (SkilliZee Sync → Enable Daily History Snapshot)."}
        </p>
      ) : (
        <div className="h-60 w-full min-w-0">
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={chartData} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: "#64748b" }} tickFormatter={(d) => String(d).slice(5)} minTickGap={24} />
              <YAxis tick={{ fontSize: 10, fill: "#94a3b8" }} tickFormatter={fmtInt} width={56} domain={["auto", "auto"]} />
              <Tooltip formatter={(val) => [fmtInt(val), metric.label]} />
              <Line type="monotone" dataKey="value" stroke={accent} strokeWidth={2} dot={false} connectNulls={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}
