/**
 * Measured summaries of an account's recent posts.
 *
 * Inputs are the posts returned by /api/meta/instagram/scrape: likes, comments,
 * contentType, timestamp and hashtags are measured; views/reach/saves are null
 * there (the media list has no per-post insights). Everything below is derived
 * only from the measured fields. A value that cannot be computed is null, never
 * a placeholder — callers render null as "—".
 */

export const FORMATS = [
  { key: "reels", label: "Reels", match: "Reel / Video" },
  { key: "carousels", label: "Carousels", match: "Carousel" },
  { key: "static", label: "Static", match: "Static Image" },
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const interactionsOf = (p) => (Number(p?.likes) || 0) + (Number(p?.comments) || 0);

const avg = (list) => (list.length ? list.reduce((s, p) => s + interactionsOf(p), 0) / list.length : null);

function formatKey(post) {
  return FORMATS.find((f) => f.match === post?.contentType)?.key || "static";
}

const normalizeUrl = (u) => String(u || "").replace(/\?.*$/, "").replace(/\/+$/, "").toLowerCase();

/**
 * Attach measured per-post insights (/api/meta/insights/posts) to the posts
 * list, matched by media id, then by permalink. Unmatched posts keep null —
 * a post without insights is unknown, never 0.
 * @param {object[]} posts          scrape posts
 * @param {object[]} insightPosts   [{ id, permalink, measured: { views, reach, saves, shares } }]
 */
export function attachPostInsights(posts = [], insightPosts = []) {
  const list = Array.isArray(posts) ? posts : [];
  const source = Array.isArray(insightPosts) ? insightPosts : [];
  if (!source.length) return list;
  const byId = new Map(source.map((p) => [String(p.id), p]));
  const byUrl = new Map(source.filter((p) => p.permalink).map((p) => [normalizeUrl(p.permalink), p]));
  const pick = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return list.map((post) => {
    const match = byId.get(String(post.id)) || byUrl.get(normalizeUrl(post.url || post.permalink));
    if (!match?.measured) return post;
    return {
      ...post,
      views: pick(match.measured.views),
      reach: pick(match.measured.reach),
      saves: pick(match.measured.saves),
      shares: pick(match.measured.shares),
    };
  });
}

/** Headline numbers for the posts window. */
export function summarizePosts(posts = [], followers = null) {
  const list = Array.isArray(posts) ? posts : [];
  const totalLikes = list.reduce((s, p) => s + (Number(p.likes) || 0), 0);
  const totalComments = list.reduce((s, p) => s + (Number(p.comments) || 0), 0);
  const avgInteractions = avg(list);

  const byFormat = FORMATS.map((f) => {
    const items = list.filter((p) => formatKey(p) === f.key);
    return { ...f, count: items.length, avgInteractions: avg(items) };
  });
  const ranked = byFormat.filter((f) => f.count > 0).sort((a, b) => b.avgInteractions - a.avgInteractions);

  const times = list.map((p) => Date.parse(p.timestamp)).filter(Number.isFinite).sort((a, b) => a - b);

  return {
    postCount: list.length,
    totalLikes,
    totalComments,
    totalInteractions: totalLikes + totalComments,
    avgInteractions,
    // Interactions per post as a share of followers — only when followers is known.
    engagementRate: avgInteractions != null && followers > 0 ? (avgInteractions / followers) * 100 : null,
    byFormat,
    topFormat: ranked[0] || null,
    since: times.length ? new Date(times[0]).toISOString() : null,
  };
}

/** Posts ordered by measured interactions, highest first. */
export function rankPosts(posts = []) {
  return [...(Array.isArray(posts) ? posts : [])].sort((a, b) => interactionsOf(b) - interactionsOf(a));
}

/**
 * Interactions on posts grouped by the week they were published, split by
 * format. Weeks run Monday–Sunday (UTC). Returns the most recent `weeks`
 * weeks that contain at least one post's window, oldest first.
 */
export function weeklyInteractions(posts = [], weeks = 8, now = Date.now()) {
  const DAY = 86_400_000;
  const startOfWeek = (t) => {
    const d = new Date(t);
    const offset = (d.getUTCDay() + 6) % 7; // Monday = 0
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - offset * DAY;
  };
  const current = startOfWeek(now);
  const buckets = Array.from({ length: weeks }, (_, i) => {
    const start = current - (weeks - 1 - i) * 7 * DAY;
    return {
      start,
      label: new Date(start).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }),
      reels: 0,
      carousels: 0,
      static: 0,
      posts: 0,
    };
  });
  for (const p of Array.isArray(posts) ? posts : []) {
    const t = Date.parse(p.timestamp);
    if (!Number.isFinite(t)) continue;
    const bucket = buckets.find((b) => t >= b.start && t < b.start + 7 * DAY);
    if (!bucket) continue;
    bucket[formatKey(p)] += interactionsOf(p);
    bucket.posts += 1;
  }
  return buckets;
}

/**
 * Hashtags ranked by how their posts perform against the account's average.
 * `lift` = avg interactions on posts using the tag ÷ avg across all posts.
 * Tags used on fewer than `minPosts` posts are left out — one post is an anecdote.
 */
export function hashtagLift(posts = [], { minPosts = 2, limit = 6 } = {}) {
  const list = Array.isArray(posts) ? posts : [];
  const overall = avg(list);
  if (!overall) return [];
  const byTag = new Map();
  for (const p of list) {
    for (const raw of new Set((p.hashtags || []).map((h) => String(h).toLowerCase()))) {
      if (!byTag.has(raw)) byTag.set(raw, []);
      byTag.get(raw).push(p);
    }
  }
  return [...byTag.entries()]
    .filter(([, items]) => items.length >= minPosts)
    .map(([tag, items]) => {
      const tagAvg = avg(items);
      return { tag, posts: items.length, avgInteractions: tagAvg, lift: tagAvg / overall };
    })
    .sort((a, b) => b.lift - a.lift || b.posts - a.posts)
    .slice(0, limit);
}

/**
 * Publish weekday with the highest average interactions (UTC weekday), from
 * days with at least `minPosts` posts. Measured from this account's own posts.
 */
export function bestPublishDay(posts = [], minPosts = 2) {
  const byDay = WEEKDAYS.map((day) => ({ day, items: [] }));
  for (const p of Array.isArray(posts) ? posts : []) {
    const t = Date.parse(p.timestamp);
    if (Number.isFinite(t)) byDay[new Date(t).getUTCDay()].items.push(p);
  }
  const ranked = byDay
    .filter((d) => d.items.length >= minPosts)
    .map((d) => ({ day: d.day, posts: d.items.length, avgInteractions: avg(d.items) }))
    .sort((a, b) => b.avgInteractions - a.avgInteractions);
  return ranked[0] || null;
}

/**
 * Reconstruct weekly (7d) and monthly (28d) follower growth + daily follower
 * count trajectory from Meta's `follower_count` daily net-change series and
 * current `followers_count`. Returns nulls rather than placeholders when missing.
 */
export function summarizeFollowerSeries(currentFollowers, dailySeries = []) {
  const current = typeof currentFollowers === "number" && currentFollowers >= 0 ? currentFollowers : null;
  const sorted = (Array.isArray(dailySeries) ? dailySeries : [])
    .filter((d) => d && (d.value !== undefined || d.endTime))
    .slice()
    .sort((a, b) => Date.parse(a.endTime || 0) - Date.parse(b.endTime || 0));

  if (sorted.length === 0) {
    return {
      currentFollowers: current,
      weeklyGrowth: null,
      weeklyGrowthPct: null,
      monthlyGrowth: null,
      monthlyGrowthPct: null,
      weeklyStartFollowers: null,
      monthlyStartFollowers: null,
      daysCovered: 0,
      series: [],
    };
  }

  const last28 = sorted.slice(-28);
  const last7 = last28.slice(-7);
  const weeklyGrowth = last7.reduce((s, d) => s + (Number(d.value) || 0), 0);
  const monthlyGrowth = last28.reduce((s, d) => s + (Number(d.value) || 0), 0);

  const weeklyStartFollowers = current != null ? Math.max(0, current - weeklyGrowth) : null;
  const monthlyStartFollowers = current != null ? Math.max(0, current - monthlyGrowth) : null;
  const weeklyGrowthPct = weeklyStartFollowers > 0 ? (weeklyGrowth / weeklyStartFollowers) * 100 : null;
  const monthlyGrowthPct = monthlyStartFollowers > 0 ? (monthlyGrowth / monthlyStartFollowers) * 100 : null;

  let running = monthlyStartFollowers;
  const series = last28.map((d) => {
    const gained = Number(d.value) || 0;
    if (running != null) running += gained;
    return {
      date: d.endTime || null,
      label: d.endTime
        ? new Date(d.endTime).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })
        : "",
      gained,
      followers: running,
    };
  });

  return {
    currentFollowers: current,
    weeklyGrowth,
    weeklyGrowthPct,
    monthlyGrowth,
    monthlyGrowthPct,
    weeklyStartFollowers,
    monthlyStartFollowers,
    daysCovered: last28.length,
    series,
  };
}
