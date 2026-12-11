/**
 * Publishing rules — pure functions, no I/O.
 *
 * Shared by /api/meta/publish, /api/meta/schedule, the publisher and the
 * scheduler so that what is accepted, what is sent to Meta, and how the result
 * is recorded can never drift apart. Kept free of imports so it can be tested
 * directly with node:test.
 */

/** Platforms this publisher can actually post to. */
export const SUPPORTED_PLATFORMS = ["instagram", "facebook"];

/** What a post can carry. "none" is a text-only Facebook post. */
export const MEDIA_KINDS = ["image", "video", "carousel"];

export const CAROUSEL_MIN_ITEMS = 2;
export const CAROUSEL_MAX_ITEMS = 10;

const VIDEO_EXTENSION = /\.(mp4|mov|m4v)$/i;

// Hosts Meta's servers cannot reach from the public internet.
const UNREACHABLE_HOSTS = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i;

/** True when a URL's path ends in a video extension (query string ignored). */
export function looksLikeVideo(url) {
  if (!url || typeof url !== "string") return false;
  try {
    return VIDEO_EXTENSION.test(new URL(url).pathname);
  } catch {
    return VIDEO_EXTENSION.test(url.split("?")[0]);
  }
}

/**
 * Reduce a request payload to one media description.
 *
 * Accepts the legacy single `mediaUrl` (every row already in the queue has
 * one) and the newer `mediaUrls` + `mediaType`. An explicit mediaType wins over
 * extension sniffing; without one a single URL is a video only when its path
 * ends in .mp4/.mov/.m4v.
 *
 * @returns {{ kind: "none"|"image"|"video"|"carousel", items: { url: string, isVideo: boolean }[] }}
 */
export function normalizeMedia({ mediaUrl, mediaUrls, mediaType } = {}) {
  const list = Array.isArray(mediaUrls)
    ? mediaUrls.filter((u) => typeof u === "string" && u.trim()).map((u) => u.trim())
    : [];

  if (mediaType === "carousel" || list.length > 1) {
    return { kind: "carousel", items: list.map((url) => ({ url, isVideo: looksLikeVideo(url) })) };
  }

  const single = (typeof mediaUrl === "string" && mediaUrl.trim()) || list[0] || "";
  if (!single) return { kind: "none", items: [] };

  const isVideo = mediaType === "video" || (mediaType !== "image" && looksLikeVideo(single));
  return { kind: isVideo ? "video" : "image", items: [{ url: single, isVideo }] };
}

/**
 * Check that a media URL is one Meta can actually download.
 *
 * Instagram publishing is not an upload: Meta's own servers fetch the URL. A
 * `blob:` handle, a `data:` URI or anything on a private address exists only in
 * the browser or on this machine, and fails at container creation with an
 * opaque Graph API error.
 *
 * @returns {string|null} error message, or null when the URL is fetchable
 */
export function validateMediaUrl(mediaUrl) {
  if (!mediaUrl) return null;

  if (mediaUrl.startsWith("blob:")) {
    return "That image only exists inside your browser tab (blob: URL). Instagram downloads the file from a public web address, so upload it first or paste a public https:// image URL.";
  }

  if (mediaUrl.startsWith("data:")) {
    return "Inline image data (data: URI) cannot be published. Instagram downloads the file from a public web address — upload it first or paste a public https:// image URL.";
  }

  let parsed;
  try {
    parsed = new URL(mediaUrl);
  } catch {
    return `Media URL is not a valid URL: ${mediaUrl}`;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return `Media URL must be http or https, got "${parsed.protocol}".`;
  }

  if (UNREACHABLE_HOSTS.test(parsed.hostname)) {
    return `Meta's servers cannot reach "${parsed.hostname}" — a local address is not publicly downloadable. Host the image somewhere public first.`;
  }

  return null;
}

/**
 * Validate a publish/schedule payload against the rules the publisher enforces
 * at post time. A post that fails here would also fail at Meta, so it must not
 * be published or queued.
 *
 * @returns {string|null} error message, or null when the payload is publishable
 */
export function validatePublishPayload({ caption, platforms, mediaUrl, mediaUrls, mediaType }) {
  if (!caption || typeof caption !== "string" || !caption.trim()) {
    return "Caption is required";
  }

  if (!Array.isArray(platforms) || platforms.length === 0) {
    return "At least one platform is required";
  }

  const unsupported = platforms.filter((p) => !SUPPORTED_PLATFORMS.includes(p));
  if (unsupported.length > 0) {
    return `Unsupported platform${unsupported.length > 1 ? "s" : ""}: ${unsupported.join(", ")}. Supported: ${SUPPORTED_PLATFORMS.join(", ")}`;
  }

  if (mediaType != null && !MEDIA_KINDS.includes(mediaType)) {
    return `Unknown media type "${mediaType}". Use one of: ${MEDIA_KINDS.join(", ")}`;
  }

  const media = normalizeMedia({ mediaUrl, mediaUrls, mediaType });

  if (platforms.includes("instagram") && media.kind === "none") {
    return "Media URL is required to publish to Instagram";
  }

  if (media.kind === "carousel") {
    if (media.items.length < CAROUSEL_MIN_ITEMS || media.items.length > CAROUSEL_MAX_ITEMS) {
      return `A carousel needs ${CAROUSEL_MIN_ITEMS}–${CAROUSEL_MAX_ITEMS} items; this one has ${media.items.length}.`;
    }
    if (platforms.includes("facebook") && media.items.some((i) => i.isVideo)) {
      return "Facebook multi-photo posts accept images only. Remove the video from the carousel or post it to Instagram only.";
    }
  }

  for (const [index, item] of media.items.entries()) {
    const unreachable = validateMediaUrl(item.url);
    if (unreachable) return media.items.length > 1 ? `Item ${index + 1}: ${unreachable}` : unreachable;
  }

  return null;
}

/**
 * Classify a multi-platform attempt.
 * "partial" is its own state: some platforms have the post and some do not,
 * which is neither a success nor something that can simply be retried.
 *
 * @returns {"published"|"partial"|"failed"}
 */
export function publishOutcome(results = [], errors = []) {
  if (errors.length === 0 && results.length > 0) return "published";
  if (results.length === 0) return "failed";
  return "partial";
}

/** One-line summary of per-platform errors, for logs and the legacy `error` field. */
export function describeErrors(errors = []) {
  return errors.map((e) => `${e.platform}: ${e.error}`).join("; ");
}

// ─── Meta usage headers ────────────────────────────────────────

/** Usage percentage at which we stop calling before Meta starts refusing. */
export const USAGE_BLOCK_PERCENT = 95;

function parseJsonHeader(value) {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/**
 * Read Meta's rate-limit headers.
 *
 * X-App-Usage and X-Page-Usage carry `{ call_count, total_cputime, total_time }`
 * as percentages of the rolling-hour allowance. X-Business-Use-Case-Usage (what
 * Instagram business accounts are actually limited by) maps business ids to
 * arrays of the same shape plus `estimated_time_to_regain_access` in minutes.
 *
 * @param {{ get(name: string): string|null }} headers
 * @returns {{ maxPercent: number, regainMinutes: number }|null} null when no usage header is present
 */
export function parseUsageHeaders(headers) {
  if (!headers?.get) return null;

  const samples = [];
  for (const name of ["x-app-usage", "x-page-usage", "x-ad-account-usage"]) {
    const parsed = parseJsonHeader(headers.get(name));
    if (parsed && typeof parsed === "object") samples.push(parsed);
  }

  const business = parseJsonHeader(headers.get("x-business-use-case-usage"));
  if (business && typeof business === "object") {
    for (const entries of Object.values(business)) {
      if (Array.isArray(entries)) samples.push(...entries.filter((e) => e && typeof e === "object"));
    }
  }

  if (samples.length === 0) return null;

  let maxPercent = 0;
  let regainMinutes = 0;
  for (const s of samples) {
    for (const key of ["call_count", "total_cputime", "total_time", "acc_id_util_pct"]) {
      const v = Number(s[key]);
      if (Number.isFinite(v)) maxPercent = Math.max(maxPercent, v);
    }
    const regain = Number(s.estimated_time_to_regain_access);
    if (Number.isFinite(regain)) regainMinutes = Math.max(regainMinutes, regain);
  }

  return { maxPercent, regainMinutes };
}

/**
 * How long to stop calling Meta, given a parsed usage sample.
 * Meta's own regain estimate wins; otherwise back off for five minutes once
 * usage reaches USAGE_BLOCK_PERCENT of the rolling-hour allowance.
 *
 * @returns {number} milliseconds to block (0 = keep going)
 */
export function usageBlockMs(usage) {
  if (!usage) return 0;
  if (usage.regainMinutes > 0) return usage.regainMinutes * 60 * 1000;
  if (usage.maxPercent >= USAGE_BLOCK_PERCENT) return 5 * 60 * 1000;
  return 0;
}

// ─── Scheduler state machine ───────────────────────────────────

/** A post stuck in "publishing" longer than this is treated as interrupted. */
export const STALE_PUBLISHING_MS = 15 * 60 * 1000;

export const INTERRUPTED_MESSAGE =
  "Publishing was interrupted after it started. It may or may not have reached Instagram/Facebook — check the account before scheduling it again. It was not retried automatically, to avoid posting twice.";

/**
 * May this queue row be claimed for publication right now?
 * Only a due "scheduled" row may — "publishing" belongs to another run, and a
 * "failed" or "partial" row is never retried automatically, since some of it
 * may already be live.
 *
 * @returns {string|null} reason it cannot be claimed, or null when it can
 */
export function claimBlocker(post, now = new Date()) {
  if (!post) return "not found";
  if (post.status !== "scheduled") return `status is ${post.status}`;
  const due = new Date(post.scheduledAt);
  if (Number.isNaN(due.getTime())) return "scheduledAt is invalid";
  if (due > now) return "not due yet";
  return null;
}

/** Has a "publishing" row been left behind by a run that died mid-publish? */
export function isStalePublishing(post, now = new Date()) {
  if (post?.status !== "publishing") return false;
  const since = new Date(post.claimedAt || post.updatedAt || 0).getTime();
  return now.getTime() - since > STALE_PUBLISHING_MS;
}

/**
 * Choose which discovered Facebook Page (and its linked Instagram account)
 * belongs to an accountId during Meta OAuth. A Facebook user often admins
 * multiple Pages (e.g. both CCIS and SkilliZee), so taking pages[0] can bind
 * the wrong Page to an account.
 *
 * When the account has any identifier (Page id, IG id or username), only an
 * exact match is returned — otherwise null, so the caller refuses to bind
 * another brand's Page. The "first Page with Instagram" fallback applies only
 * to accounts with no identifiers at all.
 */
export function selectPrimaryMetaPage(pages = [], { fbPageId, igAccountId, defaultUsername } = {}) {
  const list = Array.isArray(pages) ? pages : [];
  if (list.length === 0) return null;

  const cleanUser = String(defaultUsername || "").toLowerCase().trim().replace(/^@/, "");
  const matched =
    (fbPageId && list.find((p) => p.pageId === fbPageId)) ||
    (igAccountId && list.find((p) => p.instagram?.igAccountId === igAccountId)) ||
    (cleanUser && list.find((p) => String(p.instagram?.username || "").toLowerCase().trim() === cleanUser));
  if (matched) return matched;
  if (fbPageId || igAccountId || cleanUser) return null;

  return list.find((p) => p.instagram !== null) || list[0];
}
