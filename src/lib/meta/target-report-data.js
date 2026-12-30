/**
 * Fetches what `buildTargetReport` needs for the /report page, shared report
 * links and the Target Dashboard sheet sync.
 *
 * Read-only against Meta and YouTube. About 12 Graph calls per account, cached
 * per account and week; callers that didn't ask for a refresh reuse the cache.
 */
import { graphRequest, getInstagramSyncConfig } from "./instagram";
import { fetchDeepPostInsights } from "./deep-insights";
import { classifyMetaError } from "./meta-errors";
import { getDailyHistory } from "./analytics-store";
import { getCachedMetaResponse, setCachedMetaResponse } from "./response-cache";
import { ensureAccountsLoaded, listPublicAccounts } from "./account-store";
import { fetchYouTubeAnalyticsV2 } from "../youtube/youtube-analytics-v2";
import { getYouTubeTokenData } from "../youtube/youtube-auth";
import { fetchYouTubeChannelAnalytics } from "../youtube-analytics";
import { toIsoDate } from "../week-filter";
import { loadTargetSheetCached, matchAccountForBrandKey, getTargetSheetEditUrl } from "../targets-sheet";
import { PODCASTS_KEY } from "../report-access";
import { podcastTargetRows } from "../podcast-report";
import { editablePeriods, usualTargets } from "../report-targets";
import { getSetTargets, getTargetsFor } from "../report-targets-store";
import {
  addDays,
  adToBoost,
  averagePerPost,
  boostDates,
  boostOverlaps,
  boostedTotals,
  buildTargetReport,
  countFormats,
  followerChange,
  hasActiveBoost,
  mergeTotals,
  instagramFormat,
  itemsIn,
  mergeBoosts,
  organicInWindow,
  reachesBack,
  reportRows,
  splitFollowFlow,
  splitPaid,
  splitPaidByMetric,
  splitRange,
  studioMismatch,
  sumPostEngagement,
} from "../target-report";

const DAY_MS = 86400 * 1000;
const CACHE_TTL_MS = 15 * 60 * 1000;
// A result with a failed call in it is retried sooner than a good one.
const PARTIAL_TTL_MS = 10 * 60 * 1000;
const MAX_AD_ACCOUNTS = 5;
const MEDIA_LIMIT = 100;
const YOUTUBE_LIMIT = 50;
const COVERAGE_NOTE = "The monthly count is missing: there were too many posts to list";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const seconds = (iso) => Math.floor(Date.parse(`${iso}T00:00:00.000Z`) / 1000);

/** The account's recent posts, each with its live boosts when Meta allows it. */
export async function fetchMediaWithBoosts(igId, accountId) {
  const fields = "id,caption,permalink,timestamp,media_type,media_product_type,like_count,comments_count";
  const get = (f) => graphRequest(`/${igId}/media`, { fields: f, limit: MEDIA_LIMIT }, accountId);
  try {
    const res = await get(`${fields},boost_ads_list`);
    const posts = res?.data || [];
    return { posts, active: posts.filter(hasActiveBoost), boostsReadable: true };
  } catch (err) {
    // Only retry when the boost field is what Meta refused.
    if (!["permission", "unsupported"].includes(classifyMetaError(err).kind)) throw err;
    const res = await get(fields);
    return { posts: res?.data || [], active: [], boostsReadable: false };
  }
}

/** Ads promoting this account's posts. Needs `ads_read` on the token. */
async function fetchBoostAds(posts, accountId, now) {
  try {
    const accounts = await graphRequest("/me/adaccounts", { fields: "account_id", limit: MAX_AD_ACCOUNTS }, accountId);
    const ids = (accounts?.data || []).map((a) => a.account_id).filter(Boolean);
    if (!ids.length) return { ads: [], readable: false };
    const pages = await Promise.all(
      ids.map((id) =>
        graphRequest(
          `/act_${id}/ads`,
          {
            fields:
              "id,effective_status,created_time,updated_time,adset{start_time,end_time},creative{source_instagram_media_id,effective_instagram_media_id,instagram_permalink_url}",
            limit: 200,
          },
          accountId
        )
      )
    );
    return { ads: pages.flatMap((p) => p?.data || []).map((ad) => adToBoost(ad, posts, now)).filter(Boolean), readable: true };
  } catch {
    return { ads: [], readable: false };
  }
}

const POST_METRICS = "views,saved,shares,reposts,total_interactions";
const readInsights = (res) =>
  Object.fromEntries((res?.data || []).map((e) => [e.name, num(e.values?.[0]?.value ?? e.total_value?.value)]));

/** One post's lifetime numbers so far; null where Meta gave none. */
async function fetchPostNumbers(post, accountId) {
  const raw = await graphRequest(`/${post.id}/insights`, { metric: POST_METRICS }, accountId)
    .then(readInsights)
    .catch(() => fetchDeepPostInsights(post.id, post.media_type, post.media_product_type, accountId))
    .catch(() => ({}));
  return postNumbers(post, raw);
}

function postNumbers(post, raw) {
  return {
    views: num(raw.views),
    interactions: num(raw.total_interactions),
    likes: num(post.like_count),
    comments: num(post.comments_count),
    saves: num(raw.saved),
    shares: num(raw.shares),
    reposts: num(raw.reposts),
  };
}

/**
 * The numbers of each of `posts`, by id. One call covers every post since
 * `from`; a post it left out is asked for on its own.
 */
async function fetchPostsNumbers(igId, posts, from, accountId) {
  const listed = await graphRequest(
    `/${igId}/media`,
    { fields: `id,insights.metric(${POST_METRICS})`, since: seconds(from), limit: MEDIA_LIMIT },
    accountId
  ).catch(() => null);
  const insights = new Map((listed?.data || []).filter((p) => p.insights?.data?.length).map((p) => [String(p.id), readInsights(p.insights)]));
  return new Map(
    await Promise.all(
      posts.map(async (p) => {
        const raw = insights.get(String(p.id));
        return [String(p.id), raw ? postNumbers(p, raw) : await fetchPostNumbers(p, accountId)];
      })
    )
  );
}

async function fetchInstagramData(accountId, { week, month }, now) {
  const config = await getInstagramSyncConfig(accountId);
  if (!config.ready) return { ig: { connected: false, reason: "Instagram isn't connected" }, boosts: [], partial: false };

  const igId = config.instagramAccountId;
  const today = toIsoDate(now);
  const nowSec = Math.floor(now.getTime() / 1000);
  const errors = {};
  const attempt = (key, promise) =>
    promise.catch((err) => {
      errors[key] ||= classifyMetaError(err).message;
      return null;
    });
  // A month is longer than Meta allows in one call, so it comes in parts.
  const insight = (metric, w, breakdown) =>
    Promise.all(
      splitRange(w).map((part) =>
        graphRequest(
          `/${igId}/insights`,
          {
            metric,
            period: "day",
            metric_type: "total_value",
            breakdown,
            since: seconds(part.startDate),
            until: Math.min(seconds(part.endDate) + 86400, nowSec),
          },
          accountId
        )
      )
    ).then(mergeTotals);
  // If Meta won't split out ads, still take the total: the report says so.
  const split = (key, metric, w) =>
    attempt(
      key,
      insight(metric, w, "media_product_type").catch((err) => {
        if (classifyMetaError(err).kind !== "unsupported") throw err;
        return insight(metric, w);
      })
    ).then(splitPaid);
  const flow = (w) => attempt("flow", insight("follows_and_unfollows", w, "follow_type")).then(splitFollowFlow);
  const PARTS = "likes,comments,saves,shares";
  const parts = (w) =>
    attempt(
      "parts",
      insight(PARTS, w, "media_product_type").catch((err) => {
        if (classifyMetaError(err).kind !== "unsupported") throw err;
        return insight(PARTS, w);
      })
    ).then(splitPaidByMetric);

  const [viewsWeek, viewsMonth, interactionsWeek, interactionsMonth, flowWeek, flowMonth, partsWeek, partsMonth] =
    await Promise.all([
      split("views", "views", week),
      split("views", "views", month),
      split("interactions", "total_interactions", week),
      split("interactions", "total_interactions", month),
      flow(week),
      flow(month),
      parts(week),
      parts(month),
    ]);

  const historyDays = Math.round((Date.parse(today) - Date.parse(month.startDate)) / DAY_MS) + 2;
  // Meta only returns follower_count for about the last 30 days.
  const seriesStart = Math.max(seconds(month.startDate), nowSec - 29 * 86400);
  const [profile, seriesRes, media, history] = await Promise.all([
    attempt("profile", graphRequest(`/${igId}`, { fields: "followers_count" }, accountId)),
    seriesStart < nowSec
      ? attempt("series", graphRequest(`/${igId}/insights`, { metric: "follower_count", period: "day", since: seriesStart, until: nowSec }, accountId))
      : null,
    attempt("media", fetchMediaWithBoosts(igId, accountId)),
    getDailyHistory("instagram", accountId, historyDays).catch(() => []),
  ]);
  const posts = media?.posts || [];
  const { ads, readable: adsReadable } = await fetchBoostAds(posts, accountId, now);

  // `end_time` closes the day it reports, so the day itself is 24 h earlier.
  const series = (seriesRes?.data?.[0]?.values || [])
    .filter((v) => v.end_time)
    .map((v) => ({ date: toIsoDate(new Date(Date.parse(v.end_time) - DAY_MS)), value: num(v.value) }));
  const currentFollowers = num(profile?.followers_count);
  const followers = (w, f) => followerChange({ window: w, history, flow: f, series, currentFollowers, today });

  // From the month's first day to the week's last; the newest report also
  // lists boosts that started after its last day.
  const shownUntil = addDays(week.endDate, 7) >= today ? today : week.endDate;
  const boosts = mergeBoosts({
    ads,
    active: (media?.active || []).map((p) => ({ mediaId: p.id, permalink: p.permalink })),
    history,
    posts,
    today,
  }).filter((b) => boostOverlaps(b, { startDate: month.startDate, endDate: shownUntil }));
  const weekBoosts = boosts.filter((b) => boostOverlaps(b, week));
  const monthBoosts = boosts.filter((b) => boostOverlaps(b, month));
  // Post numbers are lifetime, so a boost at any time is in them.
  const boostedIds = new Set(boosts.map((b) => b.mediaId).filter(Boolean));

  // Each period's posts with their numbers so far: engagement, and the post list.
  const published = (w) => itemsIn(posts, w, (p) => p.timestamp).filter(instagramFormat);
  const periodPosts = [...new Map([...published(week), ...published(month)].map((p) => [p.id, p])).values()];
  const numbers = periodPosts.length ? await fetchPostsNumbers(igId, periodPosts, month.startDate, accountId) : new Map();
  const withNumbers = (p) => {
    const n = numbers.get(String(p.id));
    // Meta's engagement total counts a repost beside a share, so they go together.
    return { boosted: boostedIds.has(String(p.id)), ...n, shares: n.shares == null || n.reposts == null ? null : n.shares + n.reposts };
  };
  const weekPosts = media
    ? published(week).map((p) => ({
        id: String(p.id),
        title: String(p.caption || "").split("\n")[0].trim().slice(0, 80),
        permalink: p.permalink || "",
        publishedAt: p.timestamp,
        format: instagramFormat(p),
        ...withNumbers(p),
      }))
    : null;
  const engagement = (w) =>
    media && reachesBack(posts, w, (p) => p.timestamp, MEDIA_LIMIT) ? sumPostEngagement(published(w).map(withNumbers)) : null;

  const useLive = today <= addDays(week.endDate, 1);
  for (const boost of monthBoosts) {
    let live = null;
    if (useLive && boost.mediaId) {
      const post = posts.find((p) => String(p.id) === boost.mediaId);
      live = numbers.get(boost.mediaId) || (post ? await fetchPostNumbers(post, accountId) : null);
    }
    if (weekBoosts.includes(boost)) {
      boost.inWeek = true;
      boost.organic = organicInWindow(boost, week, history, live, today);
    }
    boost.organicMonth = organicInWindow(boost, month, history, live, today);
  }

  const formats = ["reel", "carousel", "static"];
  const count = (w) =>
    media ? countFormats(posts, w, { formats, formatOf: instagramFormat, dateOf: (p) => p.timestamp, limit: MEDIA_LIMIT }) : null;

  const warnings = [];
  const paid = (viewsWeek.paid || 0) + (interactionsWeek.paid || 0);
  if (paid > 0 && !weekBoosts.length) {
    warnings.push(
      "Meta reports ad activity this week, but the boosted post couldn't be identified. The ad part is removed; the post's own organic numbers are still included."
    );
  }
  if (!adsReadable) {
    warnings.push(
      media?.boostsReadable
        ? "Boosts are only known from the days this tool saw them running. Reconnect Meta with the ads_read permission to get exact dates and past boosts."
        : "Boosted posts can't be read with the current Meta token. Reconnect Meta with the ads_read permission."
    );
  }

  return {
    ig: {
      connected: true,
      reason: null,
      followers: { week: followers(week, flowWeek), month: followers(month, flowMonth) },
      flow: { week: flowWeek, month: flowMonth, reason: errors.flow || null },
      views: { week: viewsWeek, month: viewsMonth, reason: errors.views || null },
      interactions: { week: interactionsWeek, month: interactionsMonth, reason: errors.interactions || null },
      parts: {
        week: partsWeek,
        month: partsMonth,
        reason: errors.parts || null,
      },
      engagement: { week: engagement(week), month: engagement(month), reason: errors.media || null, monthNote: COVERAGE_NOTE },
      content: { week: count(week), month: count(month), reason: errors.media || null, monthNote: COVERAGE_NOTE },
      weekBoosts,
      monthBoosts: monthBoosts.map((b) => ({ organic: b.organicMonth })),
    },
    boosts,
    posts: weekPosts && { platform: "instagram", items: weekPosts, average: averagePerPost(weekPosts, "instagram") },
    warnings,
    partial: Object.keys(errors).length > 0,
  };
}

/** Change in a running total between the day before a window and its last day. */
function totalChange(history, window, key) {
  const on = (date) => num(history.find((h) => h.date === date)?.[key]);
  const before = on(addDays(window.startDate, -1));
  const after = on(window.endDate);
  return before == null || after == null ? null : after - before;
}

/** Uploads by format, and the week's videos with their numbers so far. */
async function fetchYouTubeUploads(account, { week, month }) {
  const token = await getYouTubeTokenData(account.id).catch(() => null);
  const channel = account.youtubeChannel || token?.channelId || "";
  if (!channel) return { content: { reason: "No YouTube channel is set for this account" }, posts: null };
  const analytics = await fetchYouTubeChannelAnalytics(channel).catch((err) => {
    console.error(`[Target Report] [${account.id}] YouTube uploads:`, err.message);
    return null;
  });
  if (!analytics) return { content: { reason: "The channel's videos couldn't be read" }, posts: null };

  const videos = analytics.recentVideos || [];
  const formatOf = (v) => (v.isShort ? "short" : "long");
  const count = (w) => countFormats(videos, w, { formats: ["long", "short"], formatOf, dateOf: (v) => v.publishedAt, limit: YOUTUBE_LIMIT });
  const items = itemsIn(videos, week, (v) => v.publishedAt).map((v) => ({
    id: v.id,
    title: v.title,
    permalink: v.url,
    publishedAt: v.publishedAt,
    format: formatOf(v),
    boosted: false,
    views: num(v.views),
    likes: num(v.likes),
    comments: num(v.comments),
  }));
  return {
    channelId: analytics.channel?.id || null,
    content: { week: count(week), month: count(month), reason: null, monthNote: COVERAGE_NOTE },
    posts: { platform: "youtube", items, average: averagePerPost(items, "youtube") },
  };
}

async function fetchYouTubeData(account, { week, month }, now, uploadsTask) {
  const accountId = account.id;
  const [studio, uploads] = account.youtubeChannel
    ? await Promise.all([getYouTubeTokenData(accountId).catch(() => null), uploadsTask])
    : [];
  const mismatch = studioMismatch({ studio, youtubeChannel: account.youtubeChannel, channelId: uploads?.channelId });
  const load = (w) =>
    fetchYouTubeAnalyticsV2(accountId, { startDate: w.startDate, endDate: w.endDate }).catch((err) => ({
      connected: true,
      error: err.message,
    }));
  const [w, m] = mismatch ? [{ connected: false }] : await Promise.all([load(week), load(month)]);

  if (w.connected) {
    const shape = (r) => {
      const t = r.overview?.daysCount ? r.overview.totals : null;
      const ads = (r.trafficSources || []).find((s) => s.source === "ADVERTISING");
      return t && { subscribers: t.netSubscribers, views: t.views, likes: t.likes, lost: t.subsLost, paidViews: num(ads?.views) };
    };
    const lastDay = w.overview?.dailySeries?.at(-1)?.date || null;
    return {
      yt: {
        week: shape(w),
        month: shape(m),
        reason: w.error ? "YouTube Studio returned an error" : "YouTube hasn't published data for these dates yet",
        source: "YouTube Studio",
        note: lastDay && lastDay < week.endDate ? `YouTube data so far runs to ${lastDay}` : null,
      },
      partial: Boolean(w.error || m.error),
    };
  }

  // Without this channel's Studio only the public totals are known, from daily saves.
  const days = Math.round((now.getTime() - Date.parse(month.startDate)) / DAY_MS) + 2;
  const history = await getDailyHistory("youtube", accountId, days).catch(() => []);
  const shape = (win) => ({
    subscribers: totalChange(history, win, "subscribers"),
    views: totalChange(history, win, "totalViews"),
    likes: null,
    lost: null,
    paidViews: null,
  });
  return {
    yt: {
      week: shape(week),
      month: shape(month),
      reason: mismatch || "YouTube Studio isn't connected for this account",
      source: "Daily channel totals",
      note: `${mismatch ? `${mismatch}. ` : ""}From public channel totals; promoted views can't be separated`,
    },
    // Unchecked because the channel couldn't be read: worth another try soon.
    partial: Boolean(mismatch && !uploads?.channelId),
  };
}

const inFlight = new Map();

async function loadAccountData(account, windows, { force, maxAgeMs, now }) {
  const accountId = account.id;
  // v5: engagement has its average per post. The month is in the key
  // because it can change within a week.
  const key = `target_report_v5_${windows.week.startDate}_${windows.month.startDate}`;
  if (!force) {
    const hit = await getCachedMetaResponse(accountId, key, { ttlMs: maxAgeMs });
    if (hit?.data && (!hit.data.partial || Date.now() - Date.parse(hit.fetchedAt) < PARTIAL_TTL_MS)) return hit.data;
  }
  const flightKey = `${accountId}:${key}`;
  if (inFlight.has(flightKey)) return inFlight.get(flightKey);

  const task = (async () => {
    const uploadsTask = fetchYouTubeUploads(account, windows);
    const [meta, youtube, uploads] = await Promise.all([
      fetchInstagramData(accountId, windows, now),
      fetchYouTubeData(account, windows, now, uploadsTask),
      uploadsTask,
    ]);
    const data = {
      ig: meta.ig,
      yt: { ...youtube.yt, content: uploads.content },
      boosts: meta.boosts,
      posts: [meta.posts, uploads.posts].filter(Boolean),
      warnings: meta.warnings || [],
      partial: meta.partial || youtube.partial,
      fetchedAt: now.toISOString(),
    };
    await setCachedMetaResponse(accountId, key, data);
    return data;
  })().finally(() => inFlight.delete(flightKey));
  inFlight.set(flightKey, task);
  return task;
}

/**
 * Every row the report covers: the Target Dashboard tab's, then CCWS (with the
 * CCIS targets), then each account added in Admin that no branch covers yet.
 */
async function loadRowSources(force, { withAccounts = true } = {}) {
  await ensureAccountsLoaded();
  const [sheet, accounts] = await Promise.all([loadTargetSheetCached(force), listPublicAccounts()]);
  if (!withAccounts) return [sheet.rows, []];
  const covered = new Set(brandsOf(reportRows(sheet.rows)).map((b) => matchAccountForBrandKey(b.brandKey, accounts)?.id));
  const added = accounts
    .filter((a) => !covered.has(a.id))
    .map((a) => ({
      id: a.id,
      name: a.name || a.id,
      youtube: Boolean(String(a.youtubeChannel || "").trim()),
      ccisInstagramTargets: a.ccisInstagramTargets,
    }));
  return [sheet.rows, added];
}

/** The same rows with the targets set for these dates. */
async function loadReportRows(windows, force, options) {
  const [sources, set] = await Promise.all([loadRowSources(force, options), getTargetsFor(windows)]);
  return reportRows(...sources, set);
}

/** For the Set targets page: the metrics, and each period with its usual and set targets. */
export async function loadTargetEditor(now = new Date()) {
  const periods = editablePeriods(now);
  const [sources, { podcastRows }, set] = await Promise.all([
    loadRowSources(false), loadTargetSheetCached(false), getSetTargets(periods.map((p) => p.id)),
  ]);
  const podcasts = podcastTargetRows(podcastRows);
  const usual = (period, i) => ({
    ...usualTargets(sources, period, set[i]),
    ...Object.fromEntries(podcasts.map((r) => [r.id, r[period].display])),
  });
  return {
    rows: [...reportRows(...sources), ...podcasts].map(({ id, brandKey, brandLabel, platform, metricLabel }) => ({ id, brandKey, brandLabel, platform, metricLabel })),
    periods: periods.map((p, i) => ({ ...p, set: set[i], usual: usual(p.period, i) })),
  };
}

function brandsOf(sheetRows) {
  const brands = new Map();
  for (const row of sheetRows) if (!brands.has(row.brandKey)) brands.set(row.brandKey, row.brandLabel);
  return [...brands].map(([brandKey, label]) => ({ brandKey, label }));
}

/** Branches a report or a shared link can include, then the Podcasts section. */
export async function listReportBrands() {
  return [...brandsOf(reportRows(...(await loadRowSources(false)))), { brandKey: PODCASTS_KEY, label: "Podcasts" }];
}

/**
 * The whole report for one week.
 * @param {object} windows  from resolveReportWindows
 * @param {object} options
 * @param {(brandKey: string, account: object|null) => boolean} [options.include]
 * @param {boolean} [options.force]   skip the cache
 * @param {number} [options.maxAgeMs] oldest cached data to accept
 * @param {boolean} [options.withAccounts] add accounts no sheet branch covers (the sheet sync doesn't need them)
 */
export async function loadTargetReport(
  windows,
  { include = () => true, force = false, maxAgeMs = CACHE_TTL_MS, now = new Date(), withAccounts = true } = {}
) {
  await ensureAccountsLoaded();
  const [sheetRows, accounts] = await Promise.all([loadReportRows(windows, force, { withAccounts }), listPublicAccounts()]);
  const shown = brandsOf(sheetRows)
    .map((b) => ({ ...b, account: matchAccountForBrandKey(b.brandKey, accounts) }))
    .filter((b) => include(b.brandKey, b.account));

  const loaded = await Promise.all(
    shown.map(async (b) => {
      if (!b.account) return [b.brandKey, { ig: null, yt: null, boosts: [], posts: [], warnings: [] }];
      const data = await loadAccountData(b.account, windows, { force, maxAgeMs, now }).catch((err) => {
        console.error(`[Target Report] [${b.account.id}]`, err);
        const reason = "Data couldn't be loaded";
        return {
          ig: { connected: false, reason },
          yt: { week: null, month: null, reason, content: { reason } },
          boosts: [],
          posts: [],
          warnings: [],
        };
      });
      return [b.brandKey, data];
    })
  );
  const brands = Object.fromEntries(loaded);
  const label = ({ brandKey, label: brandLabel }) => ({ brandKey, brandLabel });

  const rows = buildTargetReport({ sheetRows, brands });
  return {
    week: windows.week,
    month: windows.month,
    brands: shown.map((b) => ({ brandKey: b.brandKey, label: b.label })),
    rows,
    boosted: boostedTotals(rows),
    boosts: shown.flatMap((b) => brands[b.brandKey].boosts.map((boost) => ({ ...label(b), ...boost, dates: boostDates(boost) }))),
    // The week's posts per branch and platform, for the drop-down lists.
    posts: shown.flatMap((b) => (brands[b.brandKey].posts || []).map((list) => ({ ...label(b), ...list }))),
    warnings: shown.flatMap((b) => brands[b.brandKey].warnings.map((message) => ({ ...label(b), message }))),
    sheetUrl: getTargetSheetEditUrl(),
    // The oldest branch decides how fresh the page may claim to be.
    fetchedAt: loaded.map(([, d]) => d.fetchedAt).filter(Boolean).sort()[0] || now.toISOString(),
  };
}
