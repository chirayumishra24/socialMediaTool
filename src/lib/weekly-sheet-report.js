/**
 * Weekly Social Media Report Normalizer for Google Sheets / Apps Script Sync.
 *
 * Maps measured Instagram Graph API + YouTube Data/Analytics API metrics into
 * the 9-row weekly KPI header structure used in Google Sheets, without
 * inventing or extrapolating unavailable metrics.
 */

export const WEEKLY_SHEET_HEADERS = [
  { key: "yt_weekly_subscribers", index: 1, label: "Weekly Subscriber count on Youtube channel" },
  { key: "ig_weekly_followers", index: 2, label: "Weekly Follower Count on Instagram" },
  { key: "podcast_total_views", index: 3, label: "Total views on (Insta +Youtube) for the Podcast posted in that particular week" },
  { key: "podcast_yt_reach", index: 4, label: "Total reach on Podcast posts in that particular week (Youtube)" },
  { key: "yt_shorts_views", index: 5, label: "Total Views on YouTube Shorts for that particular week" },
  { key: "podcast_shares", index: 6, label: "Total no of Shares on podcast post in that particular week" },
  { key: "podcast_ig_saves", index: 7, label: "Total no of Saves on podcast post (Insta) in that particular week" },
  { key: "podcast_ig_comments", index: 8, label: "Total no of Comments on podcast post (Insta) in that particular week" },
  { key: "ig_reel_reach", index: 9, label: "Instagram Reel reach for that particular weekly post on Social Media" },
];

const DEFAULT_PODCAST_REGEX = /\bpodcast\b|#podcast|\bepisode\b|\bep[\s.:_-]*\d+/i;

function parseDateBoundaryMs(dateStr, endOfDay = false) {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr).trim())) return null;
  const suffix = endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z";
  const ms = Date.parse(`${String(dateStr).trim()}${suffix}`);
  return Number.isFinite(ms) ? ms : null;
}

/** Resolve `[startMs, endMs]` (defaults to rolling 7 inclusive UTC days ending at `now`). */
export function resolveWeekWindow({ startDate, endDate, now = Date.now() } = {}) {
  const endObj = new Date(now);
  const defaultEndStr = endObj.toISOString().slice(0, 10);
  const startObj = new Date(Date.parse(`${defaultEndStr}T00:00:00.000Z`) - 6 * 86400 * 1000);
  const defaultStartStr = startObj.toISOString().slice(0, 10);

  const resolvedStartStr = parseDateBoundaryMs(startDate, false) != null ? String(startDate).trim() : defaultStartStr;
  const resolvedEndStr = parseDateBoundaryMs(endDate, true) != null ? String(endDate).trim() : defaultEndStr;

  let startMs = parseDateBoundaryMs(resolvedStartStr, false);
  let endMs = parseDateBoundaryMs(resolvedEndStr, true);
  if (startMs > endMs) {
    const tmp = startMs;
    startMs = parseDateBoundaryMs(resolvedEndStr, false);
    endMs = parseDateBoundaryMs(resolvedStartStr, true);
    return { startDate: resolvedEndStr, endDate: resolvedStartStr, startMs, endMs };
  }
  return { startDate: resolvedStartStr, endDate: resolvedEndStr, startMs, endMs };
}

function isInWindow(timestamp, startMs, endMs) {
  if (!timestamp) return false;
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) && ms >= startMs && ms <= endMs;
}

function matchesKeyword(text, keyword) {
  const clean = String(keyword || "").trim();
  if (!clean || clean.toLowerCase() === "podcast") {
    return DEFAULT_PODCAST_REGEX.test(String(text || ""));
  }
  if (clean.toLowerCase() === "all" || clean === "*") {
    return true;
  }
  const terms = clean
    .split(",")
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  const haystack = String(text || "").toLowerCase();
  return terms.some((t) => haystack.includes(t));
}

function sumBy(items, getter) {
  return items.reduce((acc, item) => acc + (Number(getter(item)) || 0), 0);
}

/**
 * Pure aggregator building the 9-row weekly Google Sheets KPI table from measured
 * Instagram & YouTube payloads.
 */
export function buildWeeklySheetReport({
  account,
  igOverview = null,
  igPosts = [],
  ytV3 = null,
  ytV2 = null,
  startDate,
  endDate,
  podcastKeyword = "podcast",
  now = Date.now(),
} = {}) {
  const window = resolveWeekWindow({ startDate, endDate, now });
  const { startMs, endMs } = window;

  const igConnected = Boolean(igOverview?.connected);
  const ytConnected = Boolean(ytV3?.channel?.id);

  const safeIgPosts = Array.isArray(igPosts) ? igPosts : [];
  const safeYtVideos = Array.isArray(ytV3?.recentVideos) ? ytV3.recentVideos : [];

  const weeklyIgPosts = safeIgPosts.filter((p) => isInWindow(p.timestamp, startMs, endMs));
  const weeklyIgReels = weeklyIgPosts.filter(
    (p) => p.format === "Reel" || p.mediaProductType === "REELS" || p.mediaProductType === "REEL"
  );
  const weeklyIgPodcasts = weeklyIgPosts.filter((p) => matchesKeyword(p.caption, podcastKeyword));

  const weeklyYtVideos = safeYtVideos.filter((v) => isInWindow(v.publishedAt, startMs, endMs));
  const weeklyYtShorts = weeklyYtVideos.filter((v) => Boolean(v.isShort));
  const weeklyYtPodcasts = weeklyYtVideos.filter((v) => matchesKeyword(v.title, podcastKeyword));

  const ytTotalSubscribers = ytV3?.channel?.subscribers ?? null;
  const ytWeeklyNetSubscribers = ytV2?.overview?.weekly?.netSubscribers ?? null;
  const ytMonthlyNetSubscribers = ytV2?.overview?.totals?.netSubscribers ?? null;
  const igTotalFollowers = igOverview?.followers ?? null;
  const igWeeklyNetFollowers = igOverview?.followerGrowth?.weeklyGrowth ?? null;
  const igMonthlyNetFollowers = igOverview?.followerGrowth?.monthlyGrowth ?? null;
  const igWeeklyGrowthPct = igOverview?.followerGrowth?.weeklyGrowthPct ?? null;
  const igMonthlyGrowthPct = igOverview?.followerGrowth?.monthlyGrowthPct ?? null;

  const calcGrowthPct = (total, net) => {
    if (total == null || net == null) return null;
    const base = total - net;
    return base > 0 ? (net / base) * 100 : null;
  };
  const ytWeeklyGrowthPct = calcGrowthPct(ytTotalSubscribers, ytWeeklyNetSubscribers);
  const ytMonthlyGrowthPct = calcGrowthPct(ytTotalSubscribers, ytMonthlyNetSubscribers);
  const fmtGrowthPart = (label, net, pct) => {
    if (net == null) return null;
    const signed = `${net >= 0 ? "+" : ""}${net}`;
    const pctStr = pct != null ? ` (${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%)` : "";
    return `${label}: ${signed}${pctStr}`;
  };
  const ytGrowthNote = [
    fmtGrowthPart("7d", ytWeeklyNetSubscribers, ytWeeklyGrowthPct),
    fmtGrowthPart("28d", ytMonthlyNetSubscribers, ytMonthlyGrowthPct),
  ].filter(Boolean).join(" | ");
  const igGrowthNote = [
    fmtGrowthPart("7d", igWeeklyNetFollowers, igWeeklyGrowthPct),
    fmtGrowthPart("28d", igMonthlyNetFollowers, igMonthlyGrowthPct),
  ].filter(Boolean).join(" | ");

  const igPodcastViews = igConnected ? sumBy(weeklyIgPodcasts, (p) => p.insights?.videoViews ?? p.insights?.reach ?? 0) : null;
  const ytPodcastViews = ytConnected ? sumBy(weeklyYtPodcasts, (v) => v.views) : null;
  const combinedPodcastViews =
    igPodcastViews !== null || ytPodcastViews !== null
      ? (igPodcastViews || 0) + (ytPodcastViews || 0)
      : null;

  const ytShortsViews = ytConnected ? sumBy(weeklyYtShorts, (v) => v.views) : null;
  const igPodcastShares = igConnected ? sumBy(weeklyIgPodcasts, (p) => p.insights?.shares) : null;
  const igPodcastSaves = igConnected ? sumBy(weeklyIgPodcasts, (p) => p.insights?.saved) : null;
  const igPodcastComments = igConnected ? sumBy(weeklyIgPodcasts, (p) => p.comments) : null;
  const igReelReach = igConnected ? sumBy(weeklyIgReels, (p) => p.insights?.reach) : null;

  const rows = [
    {
      ...WEEKLY_SHEET_HEADERS[0],
      value: ytTotalSubscribers,
      weeklyNetChange: ytWeeklyNetSubscribers,
      weeklyGrowthPct: ytWeeklyGrowthPct,
      monthlyNetChange: ytMonthlyNetSubscribers,
      monthlyGrowthPct: ytMonthlyGrowthPct,
      status: ytTotalSubscribers != null ? "measured" : "not_connected",
      note: ytGrowthNote || "Total channel subscribers (connect YouTube v2 for 7d/28d growth %)",
    },
    {
      ...WEEKLY_SHEET_HEADERS[1],
      value: igTotalFollowers,
      weeklyNetChange: igWeeklyNetFollowers,
      weeklyGrowthPct: igWeeklyGrowthPct,
      monthlyNetChange: igMonthlyNetFollowers,
      monthlyGrowthPct: igMonthlyGrowthPct,
      status: igTotalFollowers != null ? "measured" : "not_connected",
      note: igGrowthNote || "Current Instagram followers",
    },
    {
      ...WEEKLY_SHEET_HEADERS[2],
      value: combinedPodcastViews,
      status: combinedPodcastViews != null ? "measured" : "not_connected",
      breakdown: {
        instagram: igPodcastViews,
        youtube: ytPodcastViews,
        igMatchedPosts: weeklyIgPodcasts.length,
        ytMatchedVideos: weeklyYtPodcasts.length,
      },
      note: `Filtered by "${podcastKeyword}" (${weeklyIgPodcasts.length} IG, ${weeklyYtPodcasts.length} YT in window)`,
    },
    {
      ...WEEKLY_SHEET_HEADERS[3],
      value: null,
      measuredFallback: ytPodcastViews,
      status: "api_unavailable",
      note: "YouTube Data/Analytics API does not expose Reach/Impressions (Studio UI only); measured YT podcast views provided in measuredFallback",
    },
    {
      ...WEEKLY_SHEET_HEADERS[4],
      value: ytShortsViews,
      status: ytShortsViews != null ? "measured" : "not_connected",
      matchedCount: weeklyYtShorts.length,
      note: `${weeklyYtShorts.length} YouTube Short(s) (<=60s) published in window`,
    },
    {
      ...WEEKLY_SHEET_HEADERS[5],
      value: igPodcastShares,
      status: igPodcastShares != null ? "measured" : "not_connected",
      breakdown: {
        instagramPodcastShares: igPodcastShares,
        youtubeChannelWeeklyShares: ytV2?.connected ? sumBy((ytV2.overview?.dailySeries || []).slice(-7), (d) => d.shares) : null,
      },
      note: "Measured from Instagram podcast post shares (YouTube API reports channel-level shares only, shown in breakdown)",
    },
    {
      ...WEEKLY_SHEET_HEADERS[6],
      value: igPodcastSaves,
      status: igPodcastSaves != null ? "measured" : "not_connected",
      matchedCount: weeklyIgPodcasts.length,
      note: `${weeklyIgPodcasts.length} IG podcast post(s) matched`,
    },
    {
      ...WEEKLY_SHEET_HEADERS[7],
      value: igPodcastComments,
      status: igPodcastComments != null ? "measured" : "not_connected",
      matchedCount: weeklyIgPodcasts.length,
      note: `${weeklyIgPodcasts.length} IG podcast post(s) matched`,
    },
    {
      ...WEEKLY_SHEET_HEADERS[8],
      value: igReelReach,
      status: igReelReach != null ? "measured" : "not_connected",
      matchedCount: weeklyIgReels.length,
      note: `${weeklyIgReels.length} Instagram Reel(s) published in window`,
    },
  ];

  return {
    accountId: account?.id || "",
    accountName: account?.name || "",
    window: {
      startDate: window.startDate,
      endDate: window.endDate,
    },
    podcastKeyword,
    connected: {
      instagram: igConnected,
      youtubeV3: ytConnected,
      youtubeV2: Boolean(ytV2?.connected),
    },
    matchedCounts: {
      weeklyIgPosts: weeklyIgPosts.length,
      weeklyIgReels: weeklyIgReels.length,
      weeklyIgPodcasts: weeklyIgPodcasts.length,
      weeklyYtVideos: weeklyYtVideos.length,
      weeklyYtShorts: weeklyYtShorts.length,
      weeklyYtPodcasts: weeklyYtPodcasts.length,
    },
    rows,
    generatedAt: new Date(now).toISOString(),
  };
}
