/**
 * Pure helpers for Instagram Stories (no I/O, importable by tests).
 *
 * Meta returns a story — and its insights — only while it is live (24 hours).
 * The tool therefore saves each live story's latest numbers (hourly via the
 * Sheet sync, and whenever the dashboard is opened) to Firestore
 * `story_snapshots/story_<accountId>_<YYYYMMDDTHHMMSS>_<storyId>`. Stories that
 * expired before the tool first saw them cannot be recovered.
 */

/** Story insight metrics, largest set first; the capture steps down if Meta refuses one. */
export const STORY_METRIC_SETS = [
  ["views", "reach", "replies", "shares", "total_interactions", "navigation", "follows", "profile_visits"],
  ["views", "reach", "replies", "shares", "total_interactions"],
  ["reach", "replies"],
];

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Compact UTC timestamp for doc ids: 2026-12-13T10:15:00Z → 20261213T101500. */
export function compactTimestamp(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString().slice(0, 19).replace(/[-:]/g, "");
}

export function storyDocId(accountId, timestamp, storyId) {
  const stamp = compactTimestamp(timestamp);
  return stamp ? `story_${accountId}_${stamp}_${storyId}` : null;
}

/** Graph insights payload → { metric: number }, only metrics Meta returned. */
export function parseStoryInsights(payload) {
  const out = {};
  for (const entry of payload?.data || []) {
    const raw = Array.isArray(entry.values) && entry.values.length ? entry.values[0]?.value : entry.total_value?.value ?? entry.value;
    const v = typeof raw === "number" ? raw : Number(raw);
    if (Number.isFinite(v)) out[entry.name] = v;
  }
  return out;
}

/** A stored story record from the live media item and its parsed insights. */
export function buildStoryRecord(accountId, media, insights, capturedAt) {
  const m = insights || {};
  return {
    accountId,
    storyId: String(media.id),
    timestamp: media.timestamp || null,
    mediaType: media.media_type || null,
    permalink: media.permalink || "",
    thumbnail: media.thumbnail_url || media.media_url || "",
    caption: String(media.caption || "").slice(0, 300),
    metrics: {
      views: num(m.views),
      reach: num(m.reach),
      replies: num(m.replies),
      shares: num(m.shares),
      totalInteractions: num(m.total_interactions),
      navigation: num(m.navigation),
      follows: num(m.follows),
      profileVisits: num(m.profile_visits),
    },
    lastCapturedAt: capturedAt,
  };
}

/** Keep stories published inside [startDate, endDate] (YYYY-MM-DD, UTC, inclusive). */
export function filterStoriesByDate(stories, startDate, endDate) {
  return (Array.isArray(stories) ? stories : []).filter((s) => {
    const day = String(s?.timestamp || "").slice(0, 10);
    return day && (!startDate || day >= startDate) && (!endDate || day <= endDate);
  });
}

/** Totals and averages across stories; a metric no story has stays null. */
export function summarizeStories(stories) {
  const list = Array.isArray(stories) ? stories : [];
  const keys = ["views", "reach", "replies", "shares", "totalInteractions", "navigation", "follows", "profileVisits"];
  const totals = {};
  const averages = {};
  for (const key of keys) {
    const values = list.map((s) => num(s?.metrics?.[key])).filter((v) => v != null);
    totals[key] = values.length ? values.reduce((a, b) => a + b, 0) : null;
    averages[key] = values.length ? Math.round((totals[key] / values.length) * 10) / 10 : null;
  }
  return { count: list.length, totals, averages };
}

/** "Stories" sheet rows for the Instagram workbook. */
export function buildStoriesSheetRows(stories) {
  const NA = "Not available";
  const v = (x) => num(x) ?? NA;
  return [...(Array.isArray(stories) ? stories : [])]
    .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")))
    .map((s) => [
      s.timestamp ? `${new Date(s.timestamp).toISOString().slice(0, 16).replace("T", " ")} UTC` : NA,
      s.mediaType || NA,
      v(s.metrics?.views),
      v(s.metrics?.reach),
      v(s.metrics?.replies),
      v(s.metrics?.shares),
      v(s.metrics?.navigation),
      v(s.metrics?.profileVisits),
      v(s.metrics?.follows),
      s.lastCapturedAt ? `${new Date(s.lastCapturedAt).toISOString().slice(0, 16).replace("T", " ")} UTC` : NA,
      s.permalink || "",
    ]);
}

export const STORIES_SHEET_HEADER = [
  "Published (UTC)",
  "Type",
  "Views",
  "Reach",
  "Replies",
  "Shares",
  "Navigation (taps & exits)",
  "Profile visits",
  "Follows",
  "Numbers as of",
  "Link",
];
