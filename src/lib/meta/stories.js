/**
 * Instagram Stories capture. Meta lists a story and its insights only while it
 * is live (24 hours), so live stories are saved on every capture; the newest
 * capture of a story overwrites the earlier numbers.
 */

import { graphRequest, getInstagramSyncConfig } from "./instagram";
import { saveStorySnapshot } from "./analytics-store";
import { classifyMetaError } from "./meta-errors";
import { STORY_METRIC_SETS, parseStoryInsights, buildStoryRecord } from "./stories-utils";

async function fetchStoryInsights(storyId, accountId) {
  let lastError = null;
  for (const metrics of STORY_METRIC_SETS) {
    try {
      const payload = await graphRequest(`/${storyId}/insights`, { metric: metrics.join(",") }, accountId);
      return { insights: parseStoryInsights(payload), error: null };
    } catch (err) {
      lastError = err;
    }
  }
  return { insights: {}, error: lastError };
}

/**
 * Save every live story of an account. One media-list call plus one insights
 * call per live story (at most 6 at a time).
 * @returns {{ saved: number, live: number, skipped?: boolean, reason?: string, insightErrors?: string[] }}
 */
export async function captureLiveStories(accountId, now = new Date()) {
  const config = await getInstagramSyncConfig(accountId);
  if (!config.ready) return { saved: 0, live: 0, skipped: true, reason: "Meta not connected" };

  const payload = await graphRequest(
    `/${config.instagramAccountId}/stories`,
    { fields: "id,media_type,media_url,thumbnail_url,permalink,timestamp,caption" },
    accountId
  );
  const live = payload?.data || [];
  const capturedAt = now.toISOString();
  const insightErrors = [];
  let saved = 0;

  for (let i = 0; i < live.length; i += 6) {
    const batch = live.slice(i, i + 6);
    const results = await Promise.all(batch.map((media) => fetchStoryInsights(media.id, accountId)));
    for (let j = 0; j < batch.length; j += 1) {
      const { insights, error } = results[j];
      if (error && !Object.keys(insights).length) insightErrors.push(classifyMetaError(error).message);
      await saveStorySnapshot(buildStoryRecord(accountId, batch[j], insights, capturedAt));
      saved += 1;
    }
  }

  return { saved, live: live.length, insightErrors: [...new Set(insightErrors)] };
}
