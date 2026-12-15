/**
 * Weekly report for the "Target Dashboard" sheet tab and the /report page.
 *
 * Pure: takes what the Meta and YouTube fetchers returned and works out each
 * row of the matrix. Rules the team asked for:
 *   - the weekly column covers one Monday–Sunday week;
 *   - weekly numbers exclude boosted posts (paid delivery, and the boosted
 *     post's own organic numbers for that week);
 *   - unfollowers are reported beside follower growth.
 * The 28-day column is Meta's full total, boosted posts included.
 *
 * Nothing is estimated: a value that could not be measured is null with a
 * reason, never 0.
 */
import { evaluateTargetProgress } from "./targets-sheet.js";
import { formatDay, formatWeekLabel, getPresetWeek, getWeekBoundsForDate, isIsoDate, toIsoDate } from "./week-filter.js";

const DAY_MS = 86400 * 1000;
export const MONTH_DAYS = 28;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The Monday–Sunday week to report and the 28 days ending that Sunday.
 * Defaults to the last complete week. Returns null for a bad or future date.
 */
export function resolveReportWindows(weekParam, now = new Date()) {
  const today = toIsoDate(now);
  const week = weekParam ? (isIsoDate(weekParam) ? getWeekBoundsForDate(weekParam) : null) : getPresetWeek("last", now);
  if (!week || week.startDate > today) return null;
  const monthStart = addDays(week.endDate, -(MONTH_DAYS - 1));
  return {
    week: { ...week, complete: week.endDate < today },
    month: { startDate: monthStart, endDate: week.endDate, label: formatWeekLabel(monthStart, week.endDate) },
  };
}

// ─── Meta payloads ───────────────────────────────────────────────────────────

function breakdownResults(payload) {
  const total = payload?.data?.[0]?.total_value;
  const results = total?.breakdowns?.[0]?.results;
  return { total: num(total?.value), results: Array.isArray(results) ? results : null };
}

/**
 * Split an account metric fetched with `breakdown=media_product_type`.
 * `AD` is paid delivery. paid is null when Meta sent no breakdown.
 */
export function splitPaid(payload) {
  const { total, results } = breakdownResults(payload);
  if (!results) return { total, paid: null };
  const sum = results.reduce((acc, r) => acc + (num(r.value) ?? 0), 0);
  const paid = results
    .filter((r) => (r.dimension_values || []).includes("AD"))
    .reduce((acc, r) => acc + (num(r.value) ?? 0), 0);
  return { total: total ?? sum, paid };
}

/**
 * `follows_and_unfollows` split by `follow_type`. Meta's docs don't name the
 * two sides; FOLLOWER is read as accounts that followed and NON_FOLLOWER as
 * accounts that unfollowed (or left), as other connectors do.
 */
export function splitFollowFlow(payload) {
  const { results } = breakdownResults(payload);
  if (!results?.length) return { followed: null, unfollowed: null };
  const of = (name) =>
    results.filter((r) => (r.dimension_values || []).includes(name)).reduce((acc, r) => acc + (num(r.value) ?? 0), 0);
  return { followed: of("FOLLOWER"), unfollowed: of("NON_FOLLOWER") };
}

// ─── Boosted posts ───────────────────────────────────────────────────────────

export function shortcodeOf(url) {
  return String(url || "").match(/instagram\.com\/(?:[^/?#]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1] || null;
}

// Ads that were never shown to anyone.
const NEVER_RAN = new Set(["DISAPPROVED", "PENDING_REVIEW", "PREAPPROVED", "PENDING_BILLING_INFO", "IN_PROCESS"]);

/**
 * An ad from `/act_<id>/ads` that promotes one of `posts`, as a boost record,
 * or null. An ad account can serve several branches, so an ad that doesn't
 * match one of this account's own posts is dropped. Meta doesn't document
 * which creative id holds the original post, so all of them are tried.
 */
export function adToBoost(ad, posts, now = new Date()) {
  if (NEVER_RAN.has(ad?.effective_status)) return null;
  const c = ad?.creative || {};
  const ids = [c.source_instagram_media_id, c.effective_instagram_media_id].filter(Boolean).map(String);
  const code = shortcodeOf(c.instagram_permalink_url);
  const post = posts.find((p) => ids.includes(String(p.id)) || (code && shortcodeOf(p.permalink) === code));
  if (!post) return null;

  const day = (v) => (v ? toIsoDate(v) : null);
  // An ad added to an older ad set only started when the ad itself was made.
  const startDate = [day(ad.adset?.start_time), day(ad.created_time)].filter(Boolean).sort().pop() || null;
  const setEnd = ad.adset?.end_time || null;
  const finished = Boolean(setEnd) && Date.parse(setEnd) <= now.getTime();
  const running = ad.effective_status === "ACTIVE" && !finished;
  // Stopped early: the last change to the ad is the closest date Meta gives.
  const stopped = ad.effective_status === "ACTIVE" ? null : day(ad.updated_time);
  const endDate = running ? null : [finished ? day(setEnd) : null, stopped].filter(Boolean).sort()[0] || null;
  return { mediaId: String(post.id), permalink: post.permalink, startDate, endDate, running };
}

/** Whether a media object's `boost_ads_list` names an ad that is live now. */
export function hasActiveBoost(media) {
  const list = media?.boost_ads_list;
  const ads = Array.isArray(list) ? list : list?.data || [];
  // The field reference says ACTIVE only, the launch post says past ads too.
  return ads.some((ad) => !Object.values(ad || {}).some((v) => /^(inactive|paused|completed|archived|deleted)$/i.test(String(v))));
}

/**
 * One record per boosted post, from three sources (best first):
 *   ads:     the ad account's own ads, with exact start/end dates
 *   active:  media Meta lists as boosted right now (boost_ads_list)
 *   history: daily snapshots that saw the post boosted, so a finished boost
 *            keeps its dates (accurate to the day)
 * Several boosts of one post become one record spanning first start–last end.
 */
export function mergeBoosts({ ads = [], active = [], history = [], posts = [], today }) {
  const byKey = new Map();
  const postById = new Map(posts.map((p) => [String(p.id), p]));
  const postByCode = new Map(posts.map((p) => [shortcodeOf(p.permalink), p]).filter(([code]) => code));

  const add = ({ mediaId, permalink, startDate = null, endDate = null, running = false, exact = false }) => {
    const post = postById.get(String(mediaId || "")) || postByCode.get(shortcodeOf(permalink)) || null;
    const key = String(post?.id || shortcodeOf(permalink) || mediaId || "");
    if (!key) return;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, {
        mediaId: post ? String(post.id) : mediaId ? String(mediaId) : null,
        permalink: post?.permalink || permalink || "",
        title: String(post?.caption || "").split("\n")[0].trim().slice(0, 80),
        publishedAt: post?.timestamp || null,
        startDate,
        endDate: running ? null : endDate,
        running,
        exactDates: exact,
      });
      return;
    }
    // Dates from the ad account win: Meta can keep listing an ad as ACTIVE
    // after its end date.
    if (prev.exactDates && !exact) return;
    if (startDate && (!prev.startDate || startDate < prev.startDate)) prev.startDate = startDate;
    prev.running = prev.running || running;
    prev.endDate = prev.running ? null : [prev.endDate, endDate].filter(Boolean).sort().pop() || null;
  };

  for (const ad of ads) add({ ...ad, exact: true });
  for (const day of history) {
    for (const b of day.boosts || []) add({ mediaId: b.mediaId, permalink: b.permalink, startDate: day.date, endDate: day.date });
  }
  for (const a of active) add({ ...a, startDate: today, running: true });

  return [...byKey.values()].sort((a, b) => String(b.startDate || "").localeCompare(String(a.startDate || "")));
}

export function boostOverlaps(boost, { startDate, endDate }) {
  if (!boost.startDate || boost.startDate > endDate) return false;
  return boost.running || !boost.endDate || boost.endDate >= startDate;
}

/**
 * A boosted post's own organic views and interactions inside the week. Meta
 * only gives lifetime numbers per post, so this is lifetime at the week's end
 * minus lifetime the day before it started, both from daily snapshots. A post
 * published inside the week started from zero.
 */
export function organicInWeek(boost, week, history, livePost, today) {
  const byDate = new Map(history.map((h) => [h.date, h.posts || {}]));
  const at = (date) => byDate.get(date)?.[boost.mediaId] || null;
  const published = boost.publishedAt ? toIsoDate(boost.publishedAt) : null;

  const start = published && published >= week.startDate ? { views: 0, interactions: 0 } : at(addDays(week.startDate, -1));
  // While the week is running, or just over, the live number is the week's end.
  const end = at(week.endDate) || (today <= addDays(week.endDate, 1) ? livePost : null);
  const diff = (key) => {
    const a = num(start?.[key]);
    const b = num(end?.[key]);
    return a == null || b == null ? null : Math.max(0, b - a);
  };
  return { views: diff("views"), interactions: diff("interactions") };
}

// ─── Values ──────────────────────────────────────────────────────────────────

/** Account total minus paid delivery minus the boosted posts' organic part. */
export function excludeBoosted(split, boosts, key) {
  if (num(split?.total) == null) return { value: null, removed: null, notes: [] };
  const notes = [];
  if (split.paid == null) notes.push("Meta didn't split out ad activity, so it may still be included");
  const organic = boosts.reduce((acc, b) => acc + (num(b.organic?.[key]) ?? 0), 0);
  const unknown = boosts.filter((b) => num(b.organic?.[key]) == null).length;
  if (unknown) {
    notes.push(
      `Ad activity removed, but the organic part of ${unknown} boosted post${unknown === 1 ? "" : "s"} isn't known for this week`
    );
  }
  const removed = (split.paid ?? 0) + organic;
  return { value: Math.max(0, split.total - removed), removed: split.paid == null && !organic ? null : removed, notes };
}

/** Follower change over a window, best source first. */
export function followerChange({ window, history, flow, series, currentFollowers, today }) {
  const followersOn = (date) => num(history.find((h) => h.date === date)?.followers);
  const before = followersOn(addDays(window.startDate, -1));
  const after = followersOn(window.endDate);
  const pct = (net, base) => (base > 0 ? (net / base) * 100 : null);

  if (before != null && after != null) {
    return { net: after - before, pct: pct(after - before, before), source: "Daily follower totals" };
  }
  // Without saved totals the percentage is against today's count.
  const approxPct = (net) => {
    const base = num(currentFollowers) == null ? null : currentFollowers - net;
    return base == null ? null : pct(net, base);
  };
  if (num(flow?.followed) != null && num(flow?.unfollowed) != null) {
    const net = flow.followed - flow.unfollowed;
    return { net, pct: approxPct(net), source: "Meta follows minus unfollows" };
  }
  const lastDay = window.endDate < today ? window.endDate : today;
  const days = (series || []).filter((d) => d.date >= window.startDate && d.date <= lastDay);
  const expected = Math.round((Date.parse(lastDay) - Date.parse(window.startDate)) / DAY_MS) + 1;
  // Meta keeps ~30 days and posts up to 2 days late: allow that, not more.
  if (!days.length || days.length < expected - 2) return { net: null, pct: null, source: "Meta returned no follower data for these dates" };
  const net = days.reduce((acc, d) => acc + (num(d.value) ?? 0), 0);
  const note = days.length < expected ? `Follower growth covers ${days.length} of ${expected} days; Meta hasn't published the rest yet` : null;
  return { net, pct: approxPct(net), source: "Meta daily follower count", note };
}

// ─── Rows ────────────────────────────────────────────────────────────────────

// Branches reported even while the Target Dashboard tab has no rows for them.
const BRANCHES_WITHOUT_TARGETS = [{ brandKey: "ccws", brandLabel: "CCWS" }];
const DEFAULT_METRICS = {
  instagram: [["followers_growth", "Followers Growth"], ["impressions", "Impressions"], ["engagement", "Engagement"]],
  youtube: [["subscribers", "Subscribers"], ["views", "Views"], ["likes", "Likes"]],
};

/** Sheet rows plus target-less rows for the branches the sheet leaves out. */
export function addMissingBranches(sheetRows) {
  const noTarget = { min: null, max: null, display: "" };
  const missing = BRANCHES_WITHOUT_TARGETS.filter((b) => !sheetRows.some((r) => r.brandKey === b.brandKey));
  return [
    ...sheetRows,
    ...missing.flatMap((b) =>
      Object.entries(DEFAULT_METRICS).flatMap(([platform, metrics]) =>
        metrics.map(([metricKey, metricLabel]) => ({
          ...b,
          notInSheet: true,
          id: `${b.brandKey}__${platform}__${metricKey}`,
          sectionTitle: `${b.brandLabel} - ${platform === "youtube" ? "YouTube" : "Instagram"}`,
          platform,
          metricKey,
          metricLabel,
          weekly: noTarget,
          monthly: noTarget,
          quarter: noTarget,
          yearEnd: noTarget,
        }))
      )
    ),
  ];
}

const signed = (n) => `${n > 0 ? "+" : ""}${n}`;

/** "46 (+1.66%)", the format the team already uses in the sheet. */
export function formatGrowthCell({ net, pct }) {
  if (num(net) == null) return null;
  return num(pct) == null ? String(net) : `${net} (${signed(Number(pct.toFixed(2)))}%)`;
}

const none = (reason) => ({ value: null, display: null, notes: [reason] });

function instagramCells(row, ig) {
  if (!ig) return { weekly: none("No account is set up for this brand"), monthly: none("") };
  if (!ig.connected) return { weekly: none(ig.reason || "Instagram isn't connected"), monthly: none("") };

  if (row.metricKey === "followers_growth") {
    const cell = (c) => ({ value: num(c.net), display: formatGrowthCell(c), notes: num(c.net) == null ? [c.source] : [c.note].filter(Boolean) });
    return {
      weekly: cell(ig.followers.week),
      monthly: cell(ig.followers.month),
      source: ig.followers.week.source,
      followed: ig.flow.week.followed,
      unfollowersWeek: ig.flow.week.unfollowed,
      unfollowersMonth: ig.flow.month.unfollowed,
      extraNotes: ig.flow.week.unfollowed == null ? [ig.flow.reason || "Meta returned no unfollow data"] : [],
    };
  }
  const key = row.metricKey === "impressions" ? "views" : row.metricKey === "engagement" ? "interactions" : null;
  if (!key) return { weekly: none("This metric isn't mapped to Instagram data"), monthly: none("") };

  const weekly = excludeBoosted(ig[key].week, ig.weekBoosts, key);
  const monthly = num(ig[key].month?.total);
  return {
    weekly: {
      value: weekly.value,
      display: weekly.value,
      notes: weekly.value == null ? [ig[key].reason || "Meta returned no data"] : weekly.notes,
    },
    monthly: { value: monthly, display: monthly, notes: [] },
    removed: weekly.removed,
    source: key === "views" ? "Meta account views" : "Meta account interactions",
  };
}

function youtubeCells(row, yt) {
  if (!yt) return { weekly: none("No account is set up for this brand"), monthly: none("") };
  const pick = (w) => num(w?.[row.metricKey]);
  const cell = (w, fallback) => {
    const value = pick(w);
    return { value, display: value, notes: value == null ? [fallback] : [] };
  };
  const weekly = cell(yt.week, yt.reason || "YouTube returned no data for these dates");
  const paid = row.metricKey === "views" ? num(yt.week?.paidViews) : null;
  if (weekly.value != null && paid) {
    weekly.value = Math.max(0, weekly.value - paid);
    weekly.display = weekly.value;
  }
  if (weekly.value != null && yt.note) weekly.notes.push(yt.note);
  return {
    weekly,
    monthly: cell(yt.month, ""),
    removed: paid,
    unfollowersWeek: row.metricKey === "subscribers" ? num(yt.week?.lost) : undefined,
    unfollowersMonth: row.metricKey === "subscribers" ? num(yt.month?.lost) : undefined,
    source: yt.source,
  };
}

/** Text for the Unfollowers column; only the follower rows have one. */
function unfollowersText(metricKey, week, month) {
  if (metricKey !== "followers_growth" && metricKey !== "subscribers") return "";
  if (week == null && month == null) return "Not available";
  return `Weekly: ${week ?? "Not available"}\nMonthly: ${month ?? "Not available"}`;
}

/**
 * @param {object[]} sheetRows  parsed Target Dashboard rows
 * @param {Record<string, { ig: object|null, yt: object|null }>} brands  by brandKey
 */
export function buildTargetReport({ sheetRows, brands }) {
  return sheetRows
    .filter((row) => brands[row.brandKey])
    .map((row) => {
      const data = brands[row.brandKey];
      const c = row.platform === "youtube" ? youtubeCells(row, data.yt) : instagramCells(row, data.ig);
      return {
        id: row.id,
        brandKey: row.brandKey,
        brandLabel: row.brandLabel,
        sheetBrand: row.sectionTitle,
        notInSheet: Boolean(row.notInSheet),
        platform: row.platform,
        metricKey: row.metricKey,
        metricLabel: row.metricLabel,
        targets: {
          weekly: row.weekly.display,
          monthly: row.monthly.display,
          quarter: row.quarter.display,
          yearEnd: row.yearEnd.display,
        },
        weekly: { ...c.weekly, progress: evaluateTargetProgress(c.weekly.value, row.weekly) },
        monthly: { ...c.monthly, progress: evaluateTargetProgress(c.monthly.value, row.monthly) },
        followed: c.followed ?? null,
        unfollowersWeek: c.unfollowersWeek ?? null,
        unfollowersMonth: c.unfollowersMonth ?? null,
        unfollowers: unfollowersText(row.metricKey, c.unfollowersWeek, c.unfollowersMonth),
        removed: c.removed ?? null,
        source: c.source || null,
        notes: [...c.weekly.notes, ...(c.extraNotes || [])].filter(Boolean),
      };
    });
}

/** When a post was boosted, e.g. "3 Sep 2026 to 6 Sep 2026". */
export function boostDates(boost) {
  if (!boost.startDate) return "dates unknown";
  const start = `${formatDay(boost.startDate)}${boost.exactDates ? "" : " or earlier"}`;
  if (boost.running) return `since ${start}, still running`;
  return boost.endDate && boost.endDate !== boost.startDate ? `${start} to ${formatDay(boost.endDate)}` : start;
}

/** One sheet line per boost: title, dates, link. */
export function describeBoost(boost) {
  return `${boost.title || "Post"} — ${boostDates(boost)}${boost.permalink ? ` ${boost.permalink}` : ""}`;
}
