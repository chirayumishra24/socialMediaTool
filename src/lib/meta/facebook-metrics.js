/**
 * Pure helpers for Facebook Page analytics (no I/O, importable by tests).
 *
 * Meta retired page_impressions* on 15 June 2026; the replacements are the
 * "media view" metrics below. They are not 1:1 with the old impressions/reach.
 * Each metric is requested on its own, so one Meta refuses only blanks that
 * metric (with its reason) instead of the whole card.
 */

/** Daily metrics whose days can be summed into 7/28-day totals. */
export const FB_ADDITIVE_METRICS = [
  { id: "page_media_view", label: "Views" },
  { id: "page_post_engagements", label: "Post engagements" },
  { id: "page_daily_follows_unique", label: "New follows" },
  { id: "page_daily_unfollows_unique", label: "Unfollows" },
  { id: "page_views_total", label: "Page visits" },
];

/** Unique-viewer metric: summing daily uniques would double-count, so it is read per window. */
export const FB_UNIQUE_METRIC = { id: "page_total_media_view_unique", label: "Viewers (unique)" };

const DAY_MS = 86_400_000;
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Turn a Graph insights `values` array ({ value, end_time }) into a daily
 * series and 7/28-day sums. Days Meta did not return are absent, not zero;
 * an empty series gives null totals.
 */
export function summarizeDailyValues(values, now = new Date()) {
  const daily = (Array.isArray(values) ? values : [])
    .map((v) => ({
      // end_time marks the end of the day the value belongs to.
      date: v?.end_time ? new Date(Date.parse(v.end_time) - DAY_MS).toISOString().slice(0, 10) : null,
      value: num(v?.value),
    }))
    .filter((d) => d.date && d.value != null)
    .sort((a, b) => a.date.localeCompare(b.date));

  const sumSince = (days) => {
    const cutoff = new Date(now.getTime() - days * DAY_MS).toISOString().slice(0, 10);
    const inWindow = daily.filter((d) => d.date >= cutoff);
    return inWindow.length ? inWindow.reduce((s, d) => s + d.value, 0) : null;
  };

  return { daily, last7: sumSince(7), last28: sumSince(28) };
}

/** Latest value of a period=week / period=days_28 insights response. */
export function latestPeriodValue(values) {
  const list = Array.isArray(values) ? values : [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const v = num(list[i]?.value);
    if (v != null) return v;
  }
  return null;
}

/** Averages and top posts from fetchFacebookPagePosts() output. */
export function summarizeFacebookPosts(posts) {
  const list = Array.isArray(posts) ? posts : [];
  const avg = (key) =>
    list.length ? Math.round((list.reduce((s, p) => s + (num(p[key]) || 0), 0) / list.length) * 10) / 10 : null;
  const byType = {};
  for (const p of list) {
    const t = p.contentType || "Other";
    byType[t] = (byType[t] || 0) + 1;
  }
  return {
    postsAnalyzed: list.length,
    avgReactions: avg("reactions"),
    avgComments: avg("comments"),
    avgShares: avg("shares"),
    avgEngagement: avg("engagement"),
    byType: Object.entries(byType)
      .sort((a, b) => b[1] - a[1])
      .map(([type, count]) => ({ type, count })),
    topPosts: [...list].sort((a, b) => (num(b.engagement) || 0) - (num(a.engagement) || 0)).slice(0, 5),
  };
}

/**
 * Spreadsheet sheets for the Facebook Page export. Missing values are
 * "Not available" (with Meta's reason where known), never 0.
 */
export function buildFacebookSheets({ pageName, overview, exportedAt = new Date().toISOString() }) {
  const NA = "Not available";
  const v = (x) => num(x) ?? NA;
  const reason = (id) => overview?.metricErrors?.[id]?.message || "";
  const metrics = overview?.metrics || {};

  const summary = [
    ["Metric", "Last 7 days", "Last 28 days", "Note"],
    ["Page followers (now)", v(overview?.profile?.followers), "", "Measured — Facebook Page"],
    ...FB_ADDITIVE_METRICS.map((m) => [
      m.label,
      v(metrics[m.id]?.last7),
      v(metrics[m.id]?.last28),
      reason(m.id) || "Measured — sum of daily values",
    ]),
    [
      FB_UNIQUE_METRIC.label,
      v(metrics[FB_UNIQUE_METRIC.id]?.last7),
      v(metrics[FB_UNIQUE_METRIC.id]?.last28),
      reason(FB_UNIQUE_METRIC.id) || "Measured — unique per window",
    ],
    ["Posts analyzed", v(overview?.posts?.postsAnalyzed), "", "Most recent posts"],
    ["Avg reactions per post", v(overview?.posts?.avgReactions), "", "Derived from recent posts"],
    ["Avg comments per post", v(overview?.posts?.avgComments), "", "Derived from recent posts"],
    ["Avg shares per post", v(overview?.posts?.avgShares), "", "Derived from recent posts"],
    ["Exported at", exportedAt, "", ""],
  ];

  const sheets = [{ name: "FB Summary", rows: summary }];

  const dailyDates = new Set();
  for (const m of FB_ADDITIVE_METRICS) for (const d of metrics[m.id]?.daily || []) dailyDates.add(d.date);
  if (dailyDates.size) {
    const lookup = (id, date) => (metrics[id]?.daily || []).find((d) => d.date === date)?.value;
    sheets.push({
      name: "FB Daily",
      rows: [
        ["Date (UTC)", ...FB_ADDITIVE_METRICS.map((m) => m.label)],
        ...[...dailyDates].sort().map((date) => [date, ...FB_ADDITIVE_METRICS.map((m) => v(lookup(m.id, date)))]),
      ],
    });
  }

  const posts = overview?.recentPosts || [];
  if (posts.length) {
    sheets.push({
      name: "FB Posts",
      rows: [
        ["Date", "Type", "Reactions", "Comments", "Shares", "Engagement", "Message", "Link"],
        ...posts.map((p) => [
          p.timestamp ? String(p.timestamp).slice(0, 10) : NA,
          p.contentType || NA,
          v(p.reactions),
          v(p.comments),
          v(p.shares),
          v(p.engagement),
          String(p.message || "").slice(0, 500),
          p.url || "",
        ]),
      ],
    });
  }

  if (pageName) sheets[0].rows.splice(1, 0, ["Page", pageName, "", ""]);
  return sheets;
}
