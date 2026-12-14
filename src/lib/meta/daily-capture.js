/**
 * Daily history capture — one Instagram and one YouTube record per account
 * per UTC day, called by /api/cron/daily-snapshot.
 *
 * Every number is measured. A metric Meta refuses is stored as null with its
 * reason in `metricErrors`, never as 0. Running totals (followers, YouTube
 * subscribers/views) only exist "as of now", so they are captured only for
 * yesterday's record and skipped when backfilling an older day.
 */

import { graphRequest, getInstagramSyncConfig } from "./instagram";
import { fetchTotalValueMetric } from "./deep-insights";
import { classifyMetaError } from "./meta-errors";
import { saveDailyHistory } from "./analytics-store";
import { IG_DAILY_METRICS, utcDayBounds, previousUtcDateKey } from "./history-utils";
import { getYouTubeTokenData } from "../youtube/youtube-auth";
import { fetchYouTubeChannelAnalytics } from "../youtube-analytics";

const errorSummary = (err) => {
  const { kind, message } = classifyMetaError(err);
  return { kind, message };
};

/** Capture and save one day of Instagram account metrics. */
export async function captureInstagramDay(accountId, dateKey, now = new Date()) {
  const config = await getInstagramSyncConfig(accountId);
  if (!config.ready) {
    return { saved: false, skipped: true, reason: `Meta not connected (${config.missing.join(", ")})` };
  }

  const igId = config.instagramAccountId;
  const { since, until } = utcDayBounds(dateKey);
  const isLatestDay = dateKey === previousUtcDateKey(now);
  const metricErrors = {};

  // IG_DAILY_METRICS has 6 entries — within the fan-out bound of 6.
  const [values, profile] = await Promise.all([
    Promise.all(
      IG_DAILY_METRICS.map((m) => fetchTotalValueMetric(igId, m, since, until, accountId, metricErrors))
    ),
    isLatestDay
      ? graphRequest(`/${igId}`, { fields: "followers_count,media_count" }, accountId).catch((err) => {
          metricErrors.followers = errorSummary(err);
          return null;
        })
      : Promise.resolve(null),
  ]);

  const metrics = Object.fromEntries(IG_DAILY_METRICS.map((m, i) => [m, values[i]]));
  const record = {
    accountId,
    date: dateKey,
    metrics,
    metricErrors,
    capturedAt: now.toISOString(),
  };
  if (profile) {
    record.followers = typeof profile.followers_count === "number" ? profile.followers_count : null;
    record.mediaCount = typeof profile.media_count === "number" ? profile.media_count : null;
  }

  const allFailed = values.every((v) => v == null) && !profile;
  if (allFailed) {
    const first = Object.values(metricErrors)[0];
    return { saved: false, reason: first?.message || "Meta returned no data" };
  }

  await saveDailyHistory("instagram", record);
  return { saved: true, failedMetrics: Object.keys(metricErrors) };
}

/** Capture and save today's YouTube channel totals under `dateKey` (yesterday). */
export async function captureYouTubeDay(account, dateKey, now = new Date()) {
  if (dateKey !== previousUtcDateKey(now)) {
    return { saved: false, skipped: true, reason: "YouTube totals can't be backfilled" };
  }
  const oauthToken = await getYouTubeTokenData(account.id).catch(() => null);
  const target = account.youtubeChannel || oauthToken?.channelId || "";
  if (!target) return { saved: false, skipped: true, reason: "No YouTube channel set" };

  const data = await fetchYouTubeChannelAnalytics(target);
  const ch = data?.channel || {};
  const n = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  await saveDailyHistory("youtube", {
    accountId: account.id,
    date: dateKey,
    channelId: ch.id || null,
    subscribers: n(ch.subscribers),
    totalViews: n(ch.totalViews),
    videoCount: n(ch.videoCount),
    capturedAt: now.toISOString(),
  });
  return { saved: true };
}
