/**
 * Builds the data behind the alert email and the weekly report
 * (/api/cron/digest). Reads stored history and connection status; the only
 * Meta call is one recent-media list per connected account.
 */

import { getConnectionStatus } from "./meta-auth";
import { graphRequest, getInstagramSyncConfig } from "./instagram";
import { getDailyHistory } from "./analytics-store";
import { buildHistorySeries } from "./history-utils";
import { classifyMetaError } from "./meta-errors";
import {
  tokenAlerts,
  historyAlerts,
  detectPostOutliers,
  postAlerts,
  buildWeeklySummary,
} from "./digest-rules";

async function fetchRecentPosts(accountId) {
  const config = await getInstagramSyncConfig(accountId);
  if (!config.ready) return [];
  const payload = await graphRequest(
    `/${config.instagramAccountId}/media`,
    { fields: "id,caption,timestamp,like_count,comments_count,permalink", limit: 40 },
    accountId
  );
  return (payload?.data || []).map((m) => ({
    id: m.id,
    caption: m.caption || "",
    timestamp: m.timestamp || null,
    likes: typeof m.like_count === "number" ? m.like_count : null,
    comments: typeof m.comments_count === "number" ? m.comments_count : null,
    permalink: m.permalink || "",
  }));
}

/** @param {{ id: string, name?: string }} account */
export async function buildAccountDigest(account, now = new Date()) {
  const [status, igRecords, ytRecords, posts] = await Promise.all([
    getConnectionStatus(account.id).catch(() => null),
    getDailyHistory("instagram", account.id, 15).catch(() => []),
    getDailyHistory("youtube", account.id, 15).catch(() => []),
    fetchRecentPosts(account.id).catch((err) => ({ error: classifyMetaError(err) })),
  ]);

  const igSeries = buildHistorySeries(igRecords, ["followers"]);
  const ytSeries = buildHistorySeries(ytRecords, ["subscribers", "totalViews"]);
  const postList = Array.isArray(posts) ? posts : [];

  const alerts = [...tokenAlerts(account, status)];
  if (status?.connected) {
    alerts.push(...historyAlerts(account, igSeries, now));
    if (!Array.isArray(posts) && posts?.error) {
      alerts.push({
        accountId: account.id,
        accountName: account.name || account.id,
        severity: "medium",
        kind: "sync_failed",
        message: `Couldn't read recent posts: ${posts.error.message}`,
        fix: posts.error.fix || null,
      });
    }
    alerts.push(...postAlerts(account, detectPostOutliers(postList, now)));
  }

  return {
    alerts,
    summary: buildWeeklySummary({ account, igSeries, ytSeries, posts: postList, now }),
  };
}
