/**
 * YouTube Analytics API v2 Client & Pure Normalizers
 *
 * Fetches private creator metrics via `youtubeanalytics.googleapis.com/v2/reports`
 * using the brand account's OAuth 2.0 token (`yt-analytics.readonly` scope):
 * - Daily overview: views, estimatedMinutesWatched, averageViewDuration,
 *   averageViewPercentage, subscribersGained, subscribersLost, likes, comments, shares
 * - Traffic sources (Shorts Feed, Suggested, Browse, Search, External)
 * - Top countries & audience demographics (ageGroup / gender)
 * - Top videos by watch time
 */

import { getValidYouTubeAccessToken } from "./youtube-auth.js";
import { countDaysInclusive, isValidDateRange } from "../week-filter.js";

const YT_ANALYTICS_API = "https://youtubeanalytics.googleapis.com/v2/reports";
const YT_VIDEOS_API = "https://www.googleapis.com/youtube/v3/videos";

function isoDateDaysAgo(daysAgo) {
  const d = new Date(Date.now() - daysAgo * 86400 * 1000);
  return d.toISOString().slice(0, 10);
}

/** Pure helper converting `{ columnHeaders, rows }` from v2 reports into keyed objects. */
export function rowsToObjects(report) {
  const headers = (report?.columnHeaders || []).map((h) => h.name);
  const rows = Array.isArray(report?.rows) ? report.rows : [];
  return rows.map((row) => {
    const obj = {};
    for (let i = 0; i < headers.length; i++) {
      obj[headers[i]] = row[i];
    }
    return obj;
  });
}

/** Pure normalizer for daily v2 report rows (computes 28d totals and 7d vs prior 7d deltas). */
export function summarizeV2DailyReport(report) {
  const days = rowsToObjects(report)
    .map((r) => {
      const views = Number(r.views || 0);
      const minutesWatched = Number(r.estimatedMinutesWatched || 0);
      const avgViewDuration = Number(r.averageViewDuration || 0);
      const avgViewPct = Number(r.averageViewPercentage || 0);
      const subsGained = Number(r.subscribersGained || 0);
      const subsLost = Number(r.subscribersLost || 0);
      const likes = Number(r.likes || 0);
      const comments = Number(r.comments || 0);
      const shares = Number(r.shares || 0);
      return {
        date: r.day,
        views,
        minutesWatched,
        avgViewDuration,
        avgViewPct,
        subsGained,
        subsLost,
        netSubscribers: subsGained - subsLost,
        likes,
        comments,
        shares,
      };
    })
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));

  const sumField = (list, key) => list.reduce((acc, d) => acc + (Number(d[key]) || 0), 0);
  const totalViews = sumField(days, "views");
  const totalMinutesWatched = sumField(days, "minutesWatched");
  const totalSubsGained = sumField(days, "subsGained");
  const totalSubsLost = sumField(days, "subsLost");
  const totalLikes = sumField(days, "likes");
  const totalComments = sumField(days, "comments");
  const totalShares = sumField(days, "shares");

  // Weighted average view duration & percentage across days with views
  const weightedDurationSum = days.reduce((acc, d) => acc + d.avgViewDuration * d.views, 0);
  const weightedPctSum = days.reduce((acc, d) => acc + d.avgViewPct * d.views, 0);

  const last7 = days.slice(-7);
  const prev7 = days.slice(-14, -7);
  const last7Views = sumField(last7, "views");
  const prev7Views = sumField(prev7, "views");
  const last7Minutes = sumField(last7, "minutesWatched");
  const last7NetSubs = sumField(last7, "netSubscribers");

  return {
    daysCount: days.length,
    totals: {
      views: totalViews,
      minutesWatched: totalMinutesWatched,
      hoursWatched: Math.round((totalMinutesWatched / 60) * 10) / 10,
      avgViewDurationSec: totalViews > 0 ? Math.round(weightedDurationSum / totalViews) : null,
      avgViewPercentage: totalViews > 0 ? Math.round((weightedPctSum / totalViews) * 10) / 10 : null,
      subsGained: totalSubsGained,
      subsLost: totalSubsLost,
      netSubscribers: totalSubsGained - totalSubsLost,
      likes: totalLikes,
      comments: totalComments,
      shares: totalShares,
    },
    weekly: {
      views: last7Views,
      prevWeekViews: prev7Views,
      viewsDeltaPct:
        prev7Views > 0 ? Math.round(((last7Views - prev7Views) / prev7Views) * 1000) / 10 : null,
      hoursWatched: Math.round((last7Minutes / 60) * 10) / 10,
      netSubscribers: last7NetSubs,
      subsGained: sumField(last7, "subsGained"),
      subsLost: sumField(last7, "subsLost"),
      likes: sumField(last7, "likes"),
      comments: sumField(last7, "comments"),
      shares: sumField(last7, "shares"),
    },
    dailySeries: days,
  };
}

export function summarizeTrafficSources(report) {
  const LABELS = {
    SHORTS: "Shorts Feed",
    SUGGESTED: "Suggested Videos",
    BROWSE: "Browse Features",
    YT_SEARCH: "YouTube Search",
    EXT_URL: "External Links",
    CHANNEL: "Channel Page",
    NOTIFICATION: "Notifications",
    PLAYLIST: "Playlists",
    NO_LINK_OTHER: "Direct / Other",
  };
  const items = rowsToObjects(report).map((r) => ({
    source: r.insightTrafficSourceType,
    label: LABELS[r.insightTrafficSourceType] || r.insightTrafficSourceType,
    views: Number(r.views || 0),
    minutesWatched: Number(r.estimatedMinutesWatched || 0),
  }));
  const totalViews = items.reduce((acc, i) => acc + i.views, 0);
  return items.map((item) => ({
    ...item,
    sharePct: totalViews > 0 ? Math.round((item.views / totalViews) * 1000) / 10 : 0,
  }));
}

async function queryV2Report(accessToken, params) {
  const url = new URL(YT_ANALYTICS_API);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    throw new Error(json?.error?.message || `YouTube Analytics API v2 failed (${res.status})`);
  }
  return json;
}

export async function fetchYouTubeAnalyticsV2(
  accountId,
  { days = 28, startDate: customStart, endDate: customEnd } = {}
) {
  const auth = await getValidYouTubeAccessToken(accountId).catch((err) => ({
    error: err.message,
  }));

  if (!auth || auth.error || !auth.accessToken) {
    return {
      connected: false,
      error: auth?.error || null,
    };
  }

  const { accessToken, tokenData } = auth;
  const hasCustomRange = isValidDateRange(customStart, customEnd);
  const todayIso = isoDateDaysAgo(0);
  const startDate = hasCustomRange ? customStart : isoDateDaysAgo(days);
  const requestedEnd = hasCustomRange ? customEnd : isoDateDaysAgo(1);
  const endDate = hasCustomRange && requestedEnd > todayIso ? todayIso : requestedEnd;
  const effectiveDays = hasCustomRange ? countDaysInclusive(customStart, customEnd) : days;

  if (hasCustomRange && startDate > todayIso) {
    return {
      connected: true,
      channelId: tokenData.channelId,
      channelTitle: tokenData.channelTitle,
      channelHandle: tokenData.channelHandle,
      connectedAt: tokenData.connectedAt,
      window: { startDate: customStart, endDate: customEnd, days: effectiveDays, selectedWeek: true },
      overview: summarizeV2DailyReport({ columnHeaders: [], rows: [] }),
      trafficSources: [],
      countries: [],
      demographics: [],
      topVideosByWatchTime: [],
    };
  }

  const [dailyRes, trafficRes, countriesRes, demoRes, videosRes] = await Promise.allSettled([
    queryV2Report(accessToken, {
      ids: "channel==MINE",
      startDate,
      endDate,
      dimensions: "day",
      metrics:
        "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained,subscribersLost,likes,comments,shares",
      sort: "day",
    }),
    queryV2Report(accessToken, {
      ids: "channel==MINE",
      startDate,
      endDate,
      dimensions: "insightTrafficSourceType",
      metrics: "views,estimatedMinutesWatched",
      sort: "-views",
      maxResults: 8,
    }),
    queryV2Report(accessToken, {
      ids: "channel==MINE",
      startDate,
      endDate,
      dimensions: "country",
      metrics: "views,estimatedMinutesWatched",
      sort: "-views",
      maxResults: 6,
    }),
    queryV2Report(accessToken, {
      ids: "channel==MINE",
      startDate,
      endDate,
      dimensions: "ageGroup,gender",
      metrics: "viewerPercentage",
      sort: "-viewerPercentage",
    }),
    queryV2Report(accessToken, {
      ids: "channel==MINE",
      startDate,
      endDate,
      dimensions: "video",
      metrics:
        "views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,subscribersGained",
      sort: "-estimatedMinutesWatched",
      maxResults: 8,
    }),
  ]);

  if (dailyRes.status === "rejected") {
    return {
      connected: true,
      channelId: tokenData.channelId,
      channelTitle: tokenData.channelTitle,
      channelHandle: tokenData.channelHandle,
      error: dailyRes.reason?.message || "Failed to fetch YouTube Analytics v2 report",
    };
  }

  const overview = summarizeV2DailyReport(dailyRes.value);
  const trafficSources =
    trafficRes.status === "fulfilled" ? summarizeTrafficSources(trafficRes.value) : [];
  const countries =
    countriesRes.status === "fulfilled"
      ? rowsToObjects(countriesRes.value).map((r) => ({
          country: r.country,
          views: Number(r.views || 0),
          minutesWatched: Number(r.estimatedMinutesWatched || 0),
        }))
      : [];
  const demographics =
    demoRes.status === "fulfilled"
      ? rowsToObjects(demoRes.value).map((r) => ({
          ageGroup: String(r.ageGroup || "").replace(/^age/, ""),
          gender: r.gender,
          viewerPercentage: Number(r.viewerPercentage || 0),
        }))
      : [];

  let topVideosByWatchTime =
    videosRes.status === "fulfilled"
      ? rowsToObjects(videosRes.value).map((r) => ({
          id: r.video,
          views: Number(r.views || 0),
          minutesWatched: Number(r.estimatedMinutesWatched || 0),
          avgViewDurationSec: Math.round(Number(r.averageViewDuration || 0)),
          avgViewPercentage: Math.round(Number(r.averageViewPercentage || 0) * 10) / 10,
          subsGained: Number(r.subscribersGained || 0),
          url: `https://youtube.com/watch?v=${r.video}`,
        }))
      : [];

  if (topVideosByWatchTime.length > 0) {
    try {
      const vidUrl = new URL(YT_VIDEOS_API);
      vidUrl.searchParams.set("part", "snippet");
      vidUrl.searchParams.set("id", topVideosByWatchTime.map((v) => v.id).join(","));
      const vRes = await fetch(vidUrl.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      const vData = await vRes.json().catch(() => ({}));
      const titleMap = new Map(
        (vData.items || []).map((i) => [
          i.id,
          {
            title: i.snippet?.title || "",
            thumbnail: i.snippet?.thumbnails?.medium?.url || i.snippet?.thumbnails?.default?.url || "",
          },
        ])
      );
      topVideosByWatchTime = topVideosByWatchTime.map((v) => ({
        ...v,
        title: titleMap.get(v.id)?.title || `Video ${v.id}`,
        thumbnail: titleMap.get(v.id)?.thumbnail || "",
      }));
    } catch {
      // Keep video IDs if metadata lookup fails
    }
  }

  return {
    connected: true,
    channelId: tokenData.channelId,
    channelTitle: tokenData.channelTitle,
    channelHandle: tokenData.channelHandle,
    connectedAt: tokenData.connectedAt,
    window: {
      startDate: hasCustomRange ? customStart : startDate,
      endDate: hasCustomRange ? customEnd : endDate,
      days: effectiveDays,
      selectedWeek: hasCustomRange,
    },
    overview,
    trafficSources,
    countries,
    demographics,
    topVideosByWatchTime,
  };
}

// ─── Per-video Studio stats (shares, reach) ──────────────────────

/**
 * Lifetime Studio stats for specific uploads: shares and thumbnail
 * impressions ("reach"). Two queries so a refused impressions metric doesn't
 * lose shares. Needs the account's YouTube Studio connection.
 * @param {string} accountId
 * @param {Array<{ id: string, publishedAt?: string }>} videos  at most 50
 * @returns {Promise<{ connected: boolean, byId: object, error?: string|null, impressionsError?: string|null }>}
 */
export async function fetchYouTubeVideoStats(accountId, videos = []) {
  const list = (Array.isArray(videos) ? videos : []).filter((v) => v?.id).slice(0, 50);
  if (!list.length) return { connected: false, byId: {} };

  const auth = await getValidYouTubeAccessToken(accountId).catch((err) => ({ error: err.message }));
  if (!auth || auth.error || !auth.accessToken) {
    return { connected: false, byId: {}, error: auth?.error || null };
  }

  const earliest = list
    .map((v) => String(v.publishedAt || "").slice(0, 10))
    .filter(Boolean)
    .sort()[0];
  const base = {
    ids: "channel==MINE",
    startDate: earliest || isoDateDaysAgo(365),
    endDate: isoDateDaysAgo(0),
    dimensions: "video",
    filters: `video==${list.map((v) => v.id).join(",")}`,
    maxResults: list.length,
  };

  const [engagementRes, reachRes] = await Promise.allSettled([
    queryV2Report(auth.accessToken, { ...base, metrics: "views,shares,estimatedMinutesWatched,averageViewPercentage", sort: "-views" }),
    queryV2Report(auth.accessToken, { ...base, metrics: "videoThumbnailImpressions", sort: "-videoThumbnailImpressions" }),
  ]);

  const byId = {};
  if (engagementRes.status === "fulfilled") {
    for (const r of rowsToObjects(engagementRes.value)) {
      byId[r.video] = {
        ...(byId[r.video] || {}),
        shares: Number(r.shares),
        minutesWatched: Number(r.estimatedMinutesWatched),
        avgViewPercentage: Math.round(Number(r.averageViewPercentage) * 10) / 10,
      };
    }
  }
  if (reachRes.status === "fulfilled") {
    for (const r of rowsToObjects(reachRes.value)) {
      byId[r.video] = { ...(byId[r.video] || {}), impressions: Number(r.videoThumbnailImpressions) };
    }
  }

  return {
    connected: true,
    window: { startDate: base.startDate, endDate: base.endDate },
    byId,
    error: engagementRes.status === "rejected" ? engagementRes.reason?.message || "Failed" : null,
    impressionsError: reachRes.status === "rejected" ? reachRes.reason?.message || "Failed" : null,
  };
}
