/**
 * Skilizee — Meta Content Publisher
 *
 * The only code that posts to Meta. Publishes single images, Reels (video) and
 * carousels to Instagram, and the matching shapes to a Facebook Page.
 *
 * Instagram publishing is a three-step flow: create a container from a public
 * URL that Meta's servers download, wait for it to finish processing, publish.
 * Validation and media classification live in ./publish-rules so the routes,
 * this file and the scheduler all apply the same rules.
 */

import { getValidAccessToken, getInstagramAccountId, getFacebookPageCredentials } from "./meta-auth";
import { buildGraphUrl, checkRateLimit, trackApiCall, recordUsageHeaders } from "./meta-config";
import { normalizeMedia, SUPPORTED_PLATFORMS, validateMediaUrl, validatePublishPayload } from "./publish-rules";

export { SUPPORTED_PLATFORMS, validateMediaUrl, validatePublishPayload };

// Container processing budgets. Images are usually FINISHED on the first poll;
// video transcoding takes minutes. The publish route allows 300s overall.
const IMAGE_POLL = { intervalMs: 2000, timeoutMs: 30_000 };
const VIDEO_POLL = { intervalMs: 5000, timeoutMs: 240_000 };

const PLATFORM_LABEL = { instagram: "Instagram", facebook: "Facebook" };

/**
 * One Graph API call with rate-limit accounting and readable errors.
 * @param {"instagram"|"facebook"} platform — which allowance the call counts against
 */
async function graphCall(platform, accountId, path, params, { method = "POST", videoHost = false } = {}) {
  const rate = checkRateLimit(platform, accountId);
  if (!rate.allowed) {
    throw new Error(
      `${PLATFORM_LABEL[platform]} API limit reached for this account. Try again in ${Math.max(1, Math.ceil(rate.resetsIn / 60000))} min.`
    );
  }

  const url = buildGraphUrl(path, params, undefined, accountId);
  // Page video uploads go to the graph-video host.
  if (videoHost) url.hostname = "graph-video.facebook.com";

  const res = await fetch(url, { method, cache: "no-store" });
  trackApiCall(platform, accountId);
  recordUsageHeaders(platform, accountId, res);

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) {
    const e = data.error || {};
    const err = new Error(e.error_user_msg || e.message || `Meta request failed with status ${res.status}`);
    if (e.code === 190 || e.type === "OAuthException") err.metaTokenExpired = true;
    err.metaCode = e.code;
    throw err;
  }
  return data;
}

// ─── Instagram ─────────────────────────────────────────────────

/**
 * Refuse early when the account has used its 24-hour API publishing allowance
 * (Meta caps API-published posts per IG account; a carousel counts as one).
 * A failure to read the quota is logged and does not block publishing.
 */
async function assertPublishingQuota(igUserId, accessToken, accountId) {
  try {
    const data = await graphCall("instagram", accountId, `/${igUserId}/content_publishing_limit`, {
      fields: "quota_usage,config",
      access_token: accessToken,
    }, { method: "GET" });
    const entry = data?.data?.[0];
    const used = Number(entry?.quota_usage);
    const total = Number(entry?.config?.quota_total);
    if (Number.isFinite(used) && Number.isFinite(total) && total > 0 && used >= total) {
      throw Object.assign(
        new Error(`Instagram's 24-hour publishing limit is used up (${used}/${total} posts). Schedule this post for later.`),
        { quotaExhausted: true }
      );
    }
  } catch (err) {
    if (err.quotaExhausted || err.metaTokenExpired) throw err;
    console.warn(`[IG Publisher] [${accountId}] Could not read publishing quota: ${err.message}`);
  }
}

/**
 * Poll containers until every one is FINISHED, failing on ERROR/EXPIRED or
 * when the budget runs out. Only unfinished containers are re-polled, so a
 * carousel of images costs one status call per item.
 */
async function waitForContainers(containerIds, accessToken, accountId, { intervalMs, timeoutMs }, deadline) {
  const pending = new Set(containerIds);

  while (pending.size > 0) {
    await new Promise((resolve) => setTimeout(resolve, intervalMs));

    for (const id of [...pending]) {
      const data = await graphCall("instagram", accountId, `/${id}`, {
        fields: "status_code,status",
        access_token: accessToken,
      }, { method: "GET" });

      const code = data.status_code;
      if (code === "FINISHED" || code === "PUBLISHED") {
        pending.delete(id);
      } else if (code === "ERROR" || code === "EXPIRED") {
        // `status` carries Meta's reason, e.g. an unsupported codec or aspect ratio.
        throw new Error(`Instagram could not process the media (${code})${data.status ? `: ${data.status}` : ""}`);
      }
    }

    if (pending.size > 0 && Date.now() > deadline) {
      throw new Error(
        `Instagram was still processing the media after ${Math.round(timeoutMs / 1000)}s. ` +
        "Nothing was published; try again, or use a shorter or smaller video."
      );
    }
  }
}

/**
 * Publish a normalized media description to Instagram.
 * @param {{ media: ReturnType<typeof normalizeMedia>, caption: string, accountId: string }} options
 */
export async function publishToInstagram({ media, caption, accountId }) {
  if (!caption) throw new Error("Caption is required for Instagram publishing.");
  if (!media || media.kind === "none") {
    throw new Error("Instagram posts need an image, a video or a carousel.");
  }

  const accessToken = await getValidAccessToken(accountId);
  const igUserId = await getInstagramAccountId(accountId);
  const create = (params) =>
    graphCall("instagram", accountId, `/${igUserId}/media`, { ...params, access_token: accessToken });

  await assertPublishingQuota(igUserId, accessToken, accountId);

  const hasVideo = media.items.some((i) => i.isVideo);
  const poll = hasVideo ? VIDEO_POLL : IMAGE_POLL;
  // One budget for the whole post: a carousel waits for its children, then its parent.
  const deadline = Date.now() + poll.timeoutMs;
  let containerId;

  console.log(`[IG Publisher] [${accountId}] Creating ${media.kind} container (${media.items.length} item${media.items.length === 1 ? "" : "s"})...`);

  if (media.kind === "carousel") {
    const childIds = [];
    for (const item of media.items) {
      const child = await create(
        item.isVideo
          ? { media_type: "VIDEO", video_url: item.url, is_carousel_item: true }
          : { image_url: item.url, is_carousel_item: true }
      );
      childIds.push(child.id);
    }
    await waitForContainers(childIds, accessToken, accountId, poll, deadline);
    containerId = (await create({ media_type: "CAROUSEL", children: childIds.join(","), caption })).id;
  } else if (media.kind === "video") {
    containerId = (await create({ media_type: "REELS", video_url: media.items[0].url, caption, share_to_feed: true })).id;
  } else {
    containerId = (await create({ image_url: media.items[0].url, caption })).id;
  }

  await waitForContainers([containerId], accessToken, accountId, poll, deadline);

  console.log(`[IG Publisher] [${accountId}] Publishing container ${containerId}...`);
  const published = await graphCall("instagram", accountId, `/${igUserId}/media_publish`, {
    creation_id: containerId,
    access_token: accessToken,
  });
  const mediaId = published.id;

  // The post is live from here on; a permalink failure must not report it as failed.
  let permalink = null;
  try {
    const data = await graphCall("instagram", accountId, `/${mediaId}`, {
      fields: "permalink",
      access_token: accessToken,
    }, { method: "GET" });
    permalink = data.permalink || null;
  } catch (err) {
    console.warn(`[IG Publisher] [${accountId}] Published ${mediaId} but could not read its permalink: ${err.message}`);
  }

  return {
    platform: "instagram",
    mediaKind: media.kind,
    mediaId,
    permalink,
    containerId,
    publishedAt: new Date().toISOString(),
  };
}

// ─── Facebook Page ─────────────────────────────────────────────

function facebookPostUrl(postId) {
  return postId ? `https://www.facebook.com/${postId.replace("_", "/posts/")}` : null;
}

/**
 * Publish to a Facebook Page: text, a photo, a video, or a multi-photo post.
 * @param {{ message: string, media?: ReturnType<typeof normalizeMedia>, link?: string, accountId: string }} options
 */
export async function publishToFacebook({ message, media = { kind: "none", items: [] }, link, accountId }) {
  if (!message && !link && media.kind === "none") {
    throw new Error("A Facebook post needs a message, a link or media.");
  }

  const { pageId, pageAccessToken } = await getFacebookPageCredentials(accountId);
  const post = (path, params, opts) =>
    graphCall("facebook", accountId, path, { ...params, access_token: pageAccessToken }, opts);

  let postId;
  let permalink;

  if (media.kind === "video") {
    const result = await post(`/${pageId}/videos`, { file_url: media.items[0].url, description: message || "" }, { videoHost: true });
    postId = result.id;
    permalink = `https://www.facebook.com/${pageId}/videos/${result.id}`;
  } else if (media.kind === "image") {
    const result = await post(`/${pageId}/photos`, { url: media.items[0].url, caption: message || "" });
    postId = result.post_id || result.id;
    permalink = facebookPostUrl(postId);
  } else if (media.kind === "carousel") {
    // Upload each photo unpublished, then attach them all to one feed post.
    const attached = {};
    for (const [i, item] of media.items.entries()) {
      if (item.isVideo) throw new Error("Facebook multi-photo posts accept images only.");
      const photo = await post(`/${pageId}/photos`, { url: item.url, published: false });
      attached[`attached_media[${i}]`] = JSON.stringify({ media_fbid: photo.id });
    }
    const result = await post(`/${pageId}/feed`, { message: message || "", ...attached });
    postId = result.id;
    permalink = facebookPostUrl(postId);
  } else {
    const result = await post(`/${pageId}/feed`, { message: message || "", link: link || undefined });
    postId = result.id;
    permalink = facebookPostUrl(postId);
  }

  return {
    platform: "facebook",
    mediaKind: media.kind,
    postId,
    permalink,
    publishedAt: new Date().toISOString(),
  };
}

// ─── Multi-Platform Publish ────────────────────────────────────

/**
 * Publish one post to every requested platform. Platforms are attempted in
 * order and independently: one failing does not stop the others, and the
 * caller gets both lists so a partial result is never reported as success.
 *
 * Callers must run validatePublishPayload first.
 *
 * @returns {Promise<{ results: object[], errors: { platform: string, error: string }[], urls: string[], mediaKind: string }>}
 */
export async function publishToMultiplePlatforms({ caption, platforms, mediaUrl, mediaUrls, mediaType, accountId }) {
  if (!caption) throw new Error("Caption is required.");
  if (!platforms?.length) throw new Error("At least one platform must be selected.");

  const media = normalizeMedia({ mediaUrl, mediaUrls, mediaType });
  const results = [];
  const errors = [];

  for (const platform of platforms) {
    try {
      if (platform === "instagram") {
        results.push(await publishToInstagram({ media, caption, accountId }));
      } else if (platform === "facebook") {
        results.push(await publishToFacebook({ message: caption, media, accountId }));
      } else {
        throw new Error(`Unsupported platform: ${platform}`);
      }
    } catch (err) {
      console.error(`[Publisher] [${accountId}] ${platform} failed:`, err.message);
      errors.push({ platform, error: err.message, ...(err.metaTokenExpired ? { tokenExpired: true } : {}) });
    }
  }

  return { results, errors, urls: results.map((r) => r.permalink).filter(Boolean), mediaKind: media.kind };
}
