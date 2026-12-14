/**
 * Skilizee — Facebook Pages API Integration
 *
 * Manages Facebook Page data: profile, posts, insights, and publishing.
 * Uses Meta Graph API v22.0 via the centralized auth layer.
 */

import { getValidAccessToken, getFacebookPageCredentials } from "./meta-auth";
import { buildGraphUrl, checkRateLimit, trackApiCall, recordUsageHeaders } from "./meta-config";
import { classifyMetaError } from "./meta-errors";
import {
  FB_ADDITIVE_METRICS,
  FB_UNIQUE_METRIC,
  summarizeDailyValues,
  latestPeriodValue,
  summarizeFacebookPosts,
} from "./facebook-metrics";

// ─── Helper: Facebook Graph Request ────────────────────────────

async function fbGraphRequest(path, params = {}, usePageToken = true, accountId) {
  const rateCheck = checkRateLimit("facebook", accountId);
  if (!rateCheck.allowed) {
    throw new Error(
      `Facebook API rate limit exceeded. Resets in ${Math.ceil(rateCheck.resetsIn / 60000)} minutes.`
    );
  }
  trackApiCall("facebook", accountId);

  let accessToken;
  if (usePageToken) {
    const creds = await getFacebookPageCredentials(accountId);
    accessToken = creds.pageAccessToken;
  } else {
    accessToken = await getValidAccessToken(accountId);
  }

  const url = buildGraphUrl(path, {
    ...params,
    access_token: accessToken,
  }, undefined, accountId);

  const response = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  recordUsageHeaders("facebook", accountId, response);

  const payload = await response.json().catch(() => ({}));

  if (!response.ok || payload?.error) {
    const message =
      payload?.error?.message || `Facebook API failed with status ${response.status}`;
    const err = new Error(message);
    err.metaCode = payload?.error?.code ?? null;
    if (payload?.error?.code === 190 || payload?.error?.type === "OAuthException") {
      err.metaTokenExpired = true;
    }
    throw err;
  }

  return payload;
}

// ─── Page Profile ──────────────────────────────────────────────

/**
 * Fetch Facebook Page profile information.
 */
export async function fetchFacebookPageProfile(pageId, accountId) {
  const id = pageId || (await getFacebookPageCredentials(accountId)).pageId;

  const data = await fbGraphRequest(`/${id}`, {
    fields: [
      "id",
      "name",
      "category",
      "category_list",
      "about",
      "description",
      "fan_count",
      "followers_count",
      "cover",
      "picture{url}",
      "website",
      "link",
      "verification_status",
      "emails",
    ].join(","),
  }, true, accountId);

  return {
    pageId: data.id,
    name: data.name || "",
    category: data.category || "",
    categories: (data.category_list || []).map((c) => c.name),
    about: data.about || data.description || "",
    followers: data.followers_count || data.fan_count || 0,
    likes: data.fan_count || 0,
    coverPhoto: data.cover?.source || "",
    profilePic: data.picture?.data?.url || "",
    website: data.website || "",
    pageUrl: data.link || `https://www.facebook.com/${data.id}`,
    isVerified: data.verification_status === "blue_verified",
    emails: data.emails || [],
  };
}

// ─── Page Posts ─────────────────────────────────────────────────

/**
 * Fetch recent Facebook Page posts with engagement metrics.
 */
export async function fetchFacebookPagePosts(pageId, limit = 12, accountId) {
  const id = pageId || (await getFacebookPageCredentials(accountId)).pageId;

  const data = await fbGraphRequest(`/${id}/posts`, {
    fields: [
      "id",
      "message",
      "created_time",
      "type",
      "status_type",
      "permalink_url",
      "full_picture",
      "shares",
      "likes.summary(true).limit(0)",
      "comments.summary(true).limit(0)",
      "reactions.summary(true).limit(0)",
    ].join(","),
    limit: Math.min(limit, 25),
  }, true, accountId);

  return (data.data || []).map((post) => {
    const likes = post.likes?.summary?.total_count || 0;
    const comments = post.comments?.summary?.total_count || 0;
    const shares = post.shares?.count || 0;
    const reactions = post.reactions?.summary?.total_count || 0;

    let contentType = "Text Post";
    if (post.type === "video") contentType = "Video";
    else if (post.type === "photo") contentType = "Photo";
    else if (post.type === "link") contentType = "Link Share";
    else if (post.type === "event") contentType = "Event";
    else if (post.status_type === "shared_story") contentType = "Shared Story";

    return {
      id: post.id,
      message: post.message || "",
      contentType,
      likes,
      comments,
      shares,
      reactions,
      engagement: likes + comments + shares,
      timestamp: post.created_time || null,
      thumbnail: post.full_picture || "",
      url: post.permalink_url || "",
      hashtags: (post.message || "").match(/#[\w]+/g) || [],
      engagementLevel:
        reactions > 1000
          ? "Very High"
          : reactions > 200
          ? "High"
          : reactions > 50
          ? "Medium"
          : "Low",
    };
  });
}

// ─── Page Insights ─────────────────────────────────────────────

/**
 * Fetch Page-level insights for a given period.
 * @param {string} pageId
 * @param {"day"|"week"|"days_28"} period
 * @param {string[]} metrics - Optional override; defaults to common engagement metrics.
 */
export async function getPageInsights(pageId, period = "week", metrics, accountId) {
  const id = pageId || (await getFacebookPageCredentials(accountId)).pageId;

  const defaultMetrics = [
    "page_impressions",
    "page_impressions_unique",
    "page_engaged_users",
    "page_post_engagements",
    "page_fan_adds",
    "page_fan_removes",
    "page_views_total",
  ];

  const metricList = metrics || defaultMetrics;

  try {
    const data = await fbGraphRequest(`/${id}/insights`, {
      metric: metricList.join(","),
      period,
    }, true, accountId);

    const result = {};
    (data.data || []).forEach((metric) => {
      const latestValue = metric.values?.[metric.values.length - 1];
      result[metric.name] = {
        value: latestValue?.value || 0,
        endTime: latestValue?.end_time || null,
        title: metric.title || metric.name,
        description: metric.description || "",
      };
    });

    return result;
  } catch (err) {
    // Some metrics may not be available for all page types
    console.warn("[Facebook] Page insights error:", err.message);
    return {};
  }
}

/**
 * Fetch insights for a specific Facebook post.
 */
export async function getPostInsights(postId, accountId) {
  const metrics = [
    "post_impressions",
    "post_impressions_unique",
    "post_engaged_users",
    "post_clicks",
    "post_reactions_like_total",
  ];

  try {
    const data = await fbGraphRequest(`/${postId}/insights`, {
      metric: metrics.join(","),
    }, true, accountId);

    const result = {};
    (data.data || []).forEach((metric) => {
      const latestValue = metric.values?.[metric.values.length - 1];
      result[metric.name] = latestValue?.value || 0;
    });

    return {
      impressions: result.post_impressions || 0,
      reach: result.post_impressions_unique || 0,
      engagedUsers: result.post_engaged_users || 0,
      clicks: result.post_clicks || 0,
      reactions: result.post_reactions_like_total || 0,
    };
  } catch (err) {
    console.warn("[Facebook] Post insights error:", err.message);
    return { impressions: 0, reach: 0, engagedUsers: 0, clicks: 0, reactions: 0 };
  }
}

// ─── Page Overview (analytics screen) ───────────────────────────

/**
 * Facebook Page analytics for the dashboard: profile, 7/28-day page metrics
 * and recent post engagement. Each metric is its own request so a metric
 * Meta refuses (deprecated, permission) is reported in `metricErrors`
 * instead of failing the whole overview. 9 Facebook calls; cache the result.
 */
export async function fetchFacebookPageOverview(accountId, now = new Date()) {
  const { pageId } = await getFacebookPageCredentials(accountId);
  const until = Math.floor(now.getTime() / 1000);
  const since = until - 28 * 86400;
  const metricErrors = {};
  const record = (id) => (err) => {
    const { kind, code, message, fix } = classifyMetaError(err);
    metricErrors[id] = { kind, code, message, fix };
    return null;
  };

  const tasks = [
    () => fetchFacebookPageProfile(pageId, accountId),
    () =>
      fetchFacebookPagePosts(pageId, 25, accountId).catch((err) => {
        record("posts")(err);
        return [];
      }),
    ...FB_ADDITIVE_METRICS.map((m) => () =>
      fbGraphRequest(`/${pageId}/insights`, { metric: m.id, period: "day", since, until }, true, accountId)
        .then((payload) => summarizeDailyValues(payload?.data?.[0]?.values, now))
        .catch(record(m.id))
    ),
    ...["week", "days_28"].map((period) => () =>
      fbGraphRequest(`/${pageId}/insights`, { metric: FB_UNIQUE_METRIC.id, period }, true, accountId)
        .then((payload) => latestPeriodValue(payload?.data?.[0]?.values))
        .catch(record(FB_UNIQUE_METRIC.id))
    ),
  ];

  // At most 6 requests in flight (see SKILL.md, rate limits).
  const results = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      while (next < tasks.length) {
        const i = next++;
        results[i] = await tasks[i]();
      }
    })
  );
  const [profile, posts, ...metricResults] = results;

  const metrics = {};
  FB_ADDITIVE_METRICS.forEach((m, i) => {
    metrics[m.id] = metricResults[i] || { daily: [], last7: null, last28: null };
  });
  const uniqueIdx = FB_ADDITIVE_METRICS.length;
  metrics[FB_UNIQUE_METRIC.id] = {
    last7: metricResults[uniqueIdx] ?? null,
    last28: metricResults[uniqueIdx + 1] ?? null,
  };

  return {
    profile,
    metrics,
    metricErrors,
    posts: summarizeFacebookPosts(posts),
    recentPosts: posts,
    fetchedAt: now.toISOString(),
  };
}
