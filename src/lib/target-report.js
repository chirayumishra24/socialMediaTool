/**
 * Weekly report for the "Target Dashboard" sheet tab and the /report page.
 *
 * Pure: takes what the Meta and YouTube fetchers returned and works out each
 * row of the matrix. Rules the team asked for:
 *   - the weekly column covers one Monday–Sunday week, the monthly column the
 *     last full calendar month before it ends;
 *   - numbers exclude boosted posts (paid delivery, and the boosted post's own
 *     organic numbers for those dates); what was left out is shown apart;
 *   - unfollowers are reported beside follower growth;
 *   - engagement counts only the posts published in the period, as in the post
 *     list: no stories and no older posts. It is also split into likes,
 *     comments, saves and shares;
 *   - each block also counts the posts published, by format.
 *
 * Nothing is estimated: a value that could not be measured is null with a
 * reason, never 0.
 */
import { evaluateTargetProgress, parseTargetValue } from "./targets-sheet.js";
import { formatDay, formatWeekLabel, getPresetWeek, getWeekBoundsForDate, isIsoDate, toIsoDate } from "./week-filter.js";

const DAY_MS = 86400 * 1000;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function addDays(iso, days) {
  return new Date(Date.parse(`${iso}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * The last calendar month that is over by `endDate` and by yesterday: for a
 * week in December that is November, 1 to 30.
 */
export function lastFullMonth(endDate, today) {
  const yesterday = addDays(today, -1);
  const until = endDate < yesterday ? endDate : yesterday;
  const monthEnd = addDays(until, 1).endsWith("-01") ? until : addDays(`${until.slice(0, 8)}01`, -1);
  const monthStart = `${monthEnd.slice(0, 8)}01`;
  return { startDate: monthStart, endDate: monthEnd, label: formatWeekLabel(monthStart, monthEnd) };
}

/**
 * The Monday–Sunday week to report and the last full calendar month before it
 * ends. Defaults to the last complete week. Returns null for a bad or future date.
 */
export function resolveReportWindows(weekParam, now = new Date()) {
  const today = toIsoDate(now);
  const week = weekParam ? (isIsoDate(weekParam) ? getWeekBoundsForDate(weekParam) : null) : getPresetWeek("last", now);
  if (!week || week.startDate > today) return null;
  return { week: { ...week, complete: week.endDate < today }, month: lastFullMonth(week.endDate, today) };
}

/**
 * A window cut into parts of at most `maxDays`. Meta refuses account totals
 * over more than 30 days, and 28 is the longest range this tool has used.
 */
export function splitRange({ startDate, endDate }, maxDays = 28) {
  const parts = [];
  for (let start = startDate; start <= endDate; start = addDays(start, maxDays)) {
    const end = addDays(start, maxDays - 1);
    parts.push({ startDate: start, endDate: end < endDate ? end : endDate });
  }
  return parts;
}

/**
 * Account totals fetched in parts, added up as if fetched at once. A total or
 * breakdown is kept only when every part has it: half a month is not a month.
 */
export function mergeTotals(payloads) {
  if (payloads.length === 1) return payloads[0];
  const entries = payloads.map((p) => p?.data || []);
  const sum = (values) => (values.every((v) => num(v) != null) ? values.reduce((a, b) => a + b, 0) : undefined);
  return {
    data: entries[0].map((first, i) => {
      const same = entries.map((list) => (first.name ? list.find((e) => e.name === first.name) : list[i]));
      const results = same.map((e) => e?.total_value?.breakdowns?.[0]?.results);
      const byDimension = new Map();
      if (results.every(Array.isArray)) {
        for (const r of results.flat()) {
          const key = JSON.stringify(r.dimension_values || []);
          byDimension.set(key, { dimension_values: r.dimension_values, values: [...(byDimension.get(key)?.values || []), r.value] });
        }
      }
      const total = { value: sum(same.map((e) => e?.total_value?.value)) };
      if (byDimension.size) {
        // A dimension missing from one part had nothing in that part.
        total.breakdowns = [{ results: [...byDimension.values()].map((r) => ({ dimension_values: r.dimension_values, value: r.values.reduce((a, b) => a + (num(b) ?? 0), 0) })) }];
      }
      return { ...(first.name && { name: first.name }), total_value: total };
    }),
  };
}

// ─── Meta payloads ───────────────────────────────────────────────────────────

function breakdownResults(entry) {
  const total = entry?.total_value;
  const results = total?.breakdowns?.[0]?.results;
  return { total: num(total?.value), results: Array.isArray(results) ? results : null };
}

/**
 * Split an account metric fetched with `breakdown=media_product_type`.
 * `AD` is paid delivery. paid is null when Meta sent no breakdown.
 */
export function splitPaid(payload) {
  return splitEntry(payload?.data?.[0]);
}

function splitEntry(entry) {
  const { total, results } = breakdownResults(entry);
  if (!results) return { total, paid: null };
  const sum = results.reduce((acc, r) => acc + (num(r.value) ?? 0), 0);
  const paid = results
    .filter((r) => (r.dimension_values || []).includes("AD"))
    .reduce((acc, r) => acc + (num(r.value) ?? 0), 0);
  return { total: total ?? sum, paid };
}

/** splitPaid for a call that asked for several metrics, by metric name. */
export function splitPaidByMetric(payload) {
  return Object.fromEntries((payload?.data || []).filter((e) => e?.name).map((e) => [e.name, splitEntry(e)]));
}

/**
 * `follows_and_unfollows` split by `follow_type`. Meta's docs don't name the
 * two sides; FOLLOWER is read as accounts that followed and NON_FOLLOWER as
 * accounts that unfollowed (or left), as other connectors do.
 */
export function splitFollowFlow(payload) {
  const { results } = breakdownResults(payload?.data?.[0]);
  if (!results?.length) return { followed: null, unfollowed: null };
  const of = (name) =>
    results.filter((r) => (r.dimension_values || []).includes(name)).reduce((acc, r) => acc + (num(r.value) ?? 0), 0);
  return { followed: of("FOLLOWER"), unfollowed: of("NON_FOLLOWER") };
}

// ─── YouTube ─────────────────────────────────────────────────────────────────

/**
 * Why the Studio login can't be used for an account whose channel is set in
 * Admin, or null when it can: the login may belong to another channel, and its
 * numbers must never stand in for this one's.
 */
export function studioMismatch({ studio, youtubeChannel, channelId }) {
  if (!studio?.channelId || !youtubeChannel) return null;
  const expected = channelId || (/^UC[\w-]{22}$/.test(youtubeChannel) ? youtubeChannel : null);
  if (!expected) return "The channel couldn't be read, so its YouTube Studio login can't be checked";
  if (expected === studio.channelId) return null;
  return `YouTube Studio is connected to a different channel${studio.channelTitle ? ` ("${studio.channelTitle}")` : ""}`;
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

// Per-post numbers the daily snapshots keep, and that a boost is removed from.
export const ORGANIC_KEYS = ["views", "interactions", "likes", "comments", "saves", "shares"];

/**
 * A boosted post's own organic numbers inside a window, the week or month. Meta
 * only gives lifetime numbers per post, so this is lifetime at the week's end
 * minus lifetime the day before it started, both from daily snapshots. A post
 * published inside the week started from zero.
 */
export function organicInWindow(boost, week, history, livePost, today) {
  const byDate = new Map(history.map((h) => [h.date, h.posts || {}]));
  const at = (date) => byDate.get(date)?.[boost.mediaId] || null;
  const published = boost.publishedAt ? toIsoDate(boost.publishedAt) : null;

  const start = published && published >= week.startDate ? {} : at(addDays(week.startDate, -1));
  // While the week is running, or just over, the live number is the week's end.
  const end = at(week.endDate) || (today <= addDays(week.endDate, 1) ? livePost : null);
  const diff = (key) => {
    const a = start && !Object.keys(start).length ? 0 : num(start?.[key]);
    const b = num(end?.[key]);
    return a == null || b == null ? null : Math.max(0, b - a);
  };
  return Object.fromEntries(ORGANIC_KEYS.map((key) => [key, diff(key)]));
}

// ─── Posts ───────────────────────────────────────────────────────────────────

/** reel, carousel or static; null for anything else (stories). */
export function instagramFormat(post) {
  if (post?.media_product_type === "STORY") return null;
  if (post?.media_product_type === "REELS" || post?.media_type === "VIDEO") return "reel";
  if (post?.media_type === "CAROUSEL_ALBUM") return "carousel";
  return post?.media_type === "IMAGE" ? "static" : null;
}

/** Items whose date (UTC day) falls inside the window. */
export function itemsIn(items, window, dateOf) {
  return items.filter((item) => {
    const day = dateOf(item) ? toIsoDate(dateOf(item)) : null;
    return day && day >= window.startDate && day <= window.endDate;
  });
}

/** Whether a list cut at `limit` items still covers the window's first day. */
export function reachesBack(items, window, dateOf, limit) {
  if (items.length < limit) return true;
  const oldest = items.map((i) => (dateOf(i) ? toIsoDate(dateOf(i)) : null)).filter(Boolean).sort()[0];
  return oldest < window.startDate;
}

/**
 * Posts per format. Null counts when the list may not reach back to the
 * window's first day (it was cut at `limit` items).
 */
export function countFormats(items, window, { formats, formatOf, dateOf, limit }) {
  if (!reachesBack(items, window, dateOf, limit)) return Object.fromEntries(formats.map((f) => [f, null]));
  const inside = itemsIn(items, window, dateOf);
  return Object.fromEntries(formats.map((f) => [f, inside.filter((i) => formatOf(i) === f).length]));
}

export const POST_COLUMNS = {
  instagram: ["views", "likes", "comments", "saves", "shares"],
  youtube: ["views", "likes", "comments"],
};

/**
 * Engagement of these posts together, boosted ones left out. A sum is null when
 * Meta gave no number for one of the posts: part of the posts isn't the total.
 * `average` is the total divided by the posts in it; null without posts.
 */
export function sumPostEngagement(items) {
  const counted = items.filter((i) => !i.boosted);
  const sum = (key) => (counted.every((i) => num(i[key]) != null) ? counted.reduce((a, i) => a + i[key], 0) : null);
  const interactions = sum("interactions");
  return {
    boosted: items.length - counted.length,
    posts: counted.length,
    interactions,
    average: counted.length && interactions != null ? Math.round(interactions / counted.length) : null,
    likes: sum("likes"),
    comments: sum("comments"),
    saves: sum("saves"),
    shares_reposts: sum("shares"),
  };
}

/** Average per post of each column; boosted posts are left out, as weekly. */
export function averagePerPost(items, platform) {
  const counted = items.filter((i) => !i.boosted);
  return {
    posts: counted.length,
    values: Object.fromEntries(
      POST_COLUMNS[platform].map((key) => {
        const values = counted.map((i) => num(i[key])).filter((v) => v != null);
        return [key, values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null];
      })
    ),
  };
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
      `Ad activity removed, but the organic part of ${unknown} boosted post${unknown === 1 ? "" : "s"} isn't known for these dates`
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

// Rows the report adds to each block; the sheet doesn't have them.
const ENGAGEMENT_PARTS = [
  ["average", "Avg. engagement per post"],
  ["likes", "Likes"],
  ["comments", "Comments"],
  ["saves", "Saves"],
  ["shares_reposts", "Shares & reposts"],
];
const CONTENT_ROWS = {
  instagram: [["reels", "Reels posted", "reel"], ["carousels", "Carousels posted", "carousel"], ["static_posts", "Static posts", "static"]],
  youtube: [["long_videos", "Long videos posted", "long"], ["shorts", "Shorts posted (up to 60 s)", "short"]],
};

// Branches reported even while the Target Dashboard tab has no rows for them.
// targetsFrom: the branch whose targets they follow until the sheet has their own.
const BRANCHES_WITHOUT_TARGETS = [{ brandKey: "ccws", brandLabel: "CCWS", targetsFrom: "ccis" }];
const DEFAULT_METRICS = {
  instagram: [["followers_growth", "Followers Growth"], ["impressions", "Impressions"], ["engagement", "Engagement"]],
  youtube: [["subscribers", "Subscribers"], ["views", "Views"], ["likes", "Likes"]],
};

// How much each branch should publish a week, until the tab has a Posts or Videos row for it.
const POSTING_ROWS = { instagram: ["posts", "Posts"], youtube: ["videos", "Videos"] };
const WEEKLY_POSTING_TARGETS = {
  ccis: { instagram: "4", youtube: "3" },
  skillizee: { instagram: "3", youtube: "3" },
  "lata-maam": { instagram: "2", youtube: "1" },
};

const sectionTitleOf = (brandLabel, platform) => `${brandLabel} - ${platform === "youtube" ? "YouTube" : "Instagram"}`;

/** Rows without targets for one branch and platform. */
function targetlessRows({ brandKey, brandLabel }, platform) {
  return DEFAULT_METRICS[platform].map(([metricKey, metricLabel]) => ({
    brandKey, brandLabel, id: `${brandKey}__${platform}__${metricKey}`, sectionTitle: sectionTitleOf(brandLabel, platform),
    platform, metricKey, metricLabel, weekly: NO_TARGET, monthly: NO_TARGET, quarter: NO_TARGET, yearEnd: NO_TARGET,
  }));
}

/** One branch and platform with the targets of another branch, or without targets when that one has no rows. */
function rowsWithTargetsOf(targetsFrom, branch, platform, sheetRows) {
  const copied = sheetRows.filter((r) => r.brandKey === targetsFrom && r.platform === platform);
  if (!copied.length) return targetlessRows(branch, platform);
  return copied.map((r) => ({
    ...r, ...branch, id: `${branch.brandKey}__${platform}__${r.metricKey}`, sectionTitle: sectionTitleOf(branch.brandLabel, platform),
  }));
}

/** Adds the weekly posting target to each block of the sheet that has no row for it. */
export function addPostingTargets(sheetRows) {
  const added = Object.entries(WEEKLY_POSTING_TARGETS).flatMap(([brandKey, targets]) =>
    Object.entries(targets).flatMap(([platform, target]) => {
      const block = sheetRows.filter((r) => r.brandKey === brandKey && r.platform === platform);
      const [metricKey, metricLabel] = POSTING_ROWS[platform];
      if (!block.length || block.some((r) => r.metricKey === metricKey)) return [];
      return [{ ...addedRow(block[0], metricKey, metricLabel), weekly: parseTargetValue(target) }];
    })
  );
  return [...sheetRows, ...added];
}

/**
 * Rows for accounts added in Admin that no sheet branch covers: Instagram
 * always, YouTube when the account has a channel. Without targets, except
 * Instagram when Admin ticks "same as CCIS".
 * @param {{ id: string, name: string, youtube: boolean, ccisInstagramTargets?: boolean }[]} accounts
 */
export function addAccountBranches(rows, accounts) {
  return [
    ...rows,
    ...accounts.flatMap((a) => {
      const branch = { brandKey: a.id, brandLabel: a.name };
      return [
        ...(a.ccisInstagramTargets ? rowsWithTargetsOf("ccis", branch, "instagram", rows) : targetlessRows(branch, "instagram")),
        ...(a.youtube ? targetlessRows(branch, "youtube") : []),
      ];
    }),
  ];
}

/**
 * Sheet rows plus rows for the branches the sheet leaves out, per platform:
 * a copy of the targetsFrom branch's rows, or target-less rows when it has none.
 */
export function addMissingBranches(sheetRows) {
  const added = BRANCHES_WITHOUT_TARGETS.flatMap(({ targetsFrom, ...b }) =>
    Object.keys(DEFAULT_METRICS).flatMap((platform) => {
      if (sheetRows.some((r) => r.brandKey === b.brandKey && r.platform === platform)) return [];
      return rowsWithTargetsOf(targetsFrom, b, platform, sheetRows);
    })
  );
  return [...sheetRows, ...added];
}

/** Rows with the targets set for these dates in place of the usual ones. `set` is { weekly, monthly }, each target text by row id. */
function applySetTargets(rows, set) {
  return rows.map((row) => {
    const periods = ["weekly", "monthly"].filter((p) => set[p]?.[row.id]);
    return periods.length ? { ...row, ...Object.fromEntries(periods.map((p) => [p, parseTargetValue(set[p][row.id])])) } : row;
  });
}

/**
 * Every row of the report with its targets: the sheet's, then CCWS, then the
 * accounts. Set targets go in first on the sheet's rows, so branches that
 * follow CCIS follow those too, then on every row, so a branch's own one wins.
 */
export function reportRows(sheetRows, accounts = [], set = {}) {
  const own = applySetTargets(addPostingTargets(sheetRows), set);
  return applySetTargets(addAccountBranches(addMissingBranches(own), accounts), set);
}

const signed = (n) => `${n > 0 ? "+" : ""}${n}`;

/** "46 (+1.66%)", the format the team already uses in the sheet. */
export function formatGrowthCell({ net, pct }) {
  if (num(net) == null) return null;
  return num(pct) == null ? String(net) : `${net} (${signed(Number(pct.toFixed(2)))}%)`;
}

const none = (reason) => ({ value: null, display: null, notes: [reason] });

function igMissing(ig) {
  if (!ig) return { weekly: none("No account is set up for this brand"), monthly: none("") };
  if (!ig.connected) return { weekly: none(ig.reason || "Instagram isn't connected"), monthly: none("") };
  return null;
}

const monthlyCell = ({ value, notes }) => ({ value, display: value, notes: notes.map((n) => `Monthly: ${n}`) });

/**
 * Engagement (its average or one of its parts) on the posts published in the window, as
 * sumPostEngagement added it up. What boosts brought is Meta's account number.
 */
function engagementCells(key, ig) {
  const missing = igMissing(ig);
  if (missing) return missing;
  const { week, month, reason, monthNote } = ig.engagement || {};
  const value = (w) => num(w?.[key]);
  const why = (w) => (w.posts === 0 ? "No posts to average" : "Meta didn't return this for every post");
  const leftOut = week?.boosted ? [`${week.boosted} boosted post${week.boosted === 1 ? "" : "s"} left out`] : [];
  const paid = (period, boosts) =>
    excludeBoosted(key === "interactions" ? ig.interactions?.[period] : ig.parts?.[period]?.[key === "shares_reposts" ? "shares" : key], boosts, key === "shares_reposts" ? "shares" : key).removed;
  return {
    weekly: { value: value(week), display: value(week), notes: value(week) == null ? [reason || why(week || {})] : leftOut },
    monthly: { value: value(month), display: value(month), notes: [] },
    notes: value(month) == null && value(week) != null ? [month ? `Monthly: ${why(month)}` : monthNote] : [],
    removed: paid("week", ig.weekBoosts),
    removedMonth: paid("month", ig.monthBoosts),
    source: "Posts published in the period, without stories",
  };
}

/** Posts published in these formats together, from the platform's own list of posts. */
function contentCells(formats, content, missing) {
  if (missing) return missing;
  const count = (counts) => {
    const each = formats.map((f) => num(counts?.[f]));
    return each.includes(null) ? null : each.reduce((a, b) => a + b, 0);
  };
  const cell = (counts, reason) => {
    const value = count(counts);
    return { value, display: value, notes: value == null ? [reason] : [] };
  };
  return {
    weekly: cell(content?.week, content?.reason || "The list of posts couldn't be read"),
    monthly: cell(content?.month, ""),
    notes: content?.month && count(content.month) == null ? [content.monthNote] : [],
  };
}

function instagramCells(row, ig) {
  const missing = igMissing(ig);
  if (missing) return missing;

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
  if (row.metricKey === "engagement") return engagementCells("interactions", ig);
  const key = row.metricKey === "impressions" ? "views" : null;
  if (!key) return { weekly: none("This metric isn't mapped to Instagram data"), monthly: none("") };

  const weekly = excludeBoosted(ig[key].week, ig.weekBoosts, key);
  const monthly = excludeBoosted(ig[key].month, ig.monthBoosts, key);
  return {
    weekly: {
      value: weekly.value,
      display: weekly.value,
      notes: weekly.value == null ? [ig[key].reason || "Meta returned no data"] : weekly.notes,
    },
    monthly: monthlyCell(monthly),
    removed: weekly.removed,
    removedMonth: monthly.removed,
    source: "Meta account views",
  };
}

function youtubeCells(row, yt) {
  if (!yt) return { weekly: none("No account is set up for this brand"), monthly: none("") };
  const pick = (w) => num(w?.[row.metricKey]);
  const paid = (w) => (row.metricKey === "views" ? num(w?.paidViews) : null);
  const cell = (w, fallback) => {
    const total = pick(w);
    const value = total == null || !paid(w) ? total : Math.max(0, total - paid(w));
    return { value, display: value, notes: value == null ? [fallback] : [] };
  };
  const weekly = cell(yt.week, yt.reason || "YouTube returned no data for these dates");
  if (weekly.value != null && yt.note) weekly.notes.push(yt.note);
  return {
    weekly,
    monthly: cell(yt.month, ""),
    removed: paid(yt.week),
    removedMonth: paid(yt.month),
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

/** Achieved minus the target to reach; null without a number on both sides. */
export function targetDifference(actual, target) {
  return num(actual) == null || num(target?.min) == null ? null : actual - target.min;
}

const withTarget = (cell, target) => ({
  ...cell,
  difference: targetDifference(cell.value, target),
  progress: evaluateTargetProgress(cell.value, target),
});

function toReportRow(row, c) {
  return {
    id: row.id,
    brandKey: row.brandKey,
    brandLabel: row.brandLabel,
    sheetBrand: row.sectionTitle,
    platform: row.platform,
    metricKey: row.metricKey,
    metricLabel: row.metricLabel,
    targets: {
      weekly: row.weekly.display,
      monthly: row.monthly.display,
      quarter: row.quarter.display,
      yearEnd: row.yearEnd.display,
    },
    weekly: withTarget(c.weekly, row.weekly),
    monthly: withTarget(c.monthly, row.monthly),
    followed: c.followed ?? null,
    unfollowersWeek: c.unfollowersWeek ?? null,
    unfollowersMonth: c.unfollowersMonth ?? null,
    unfollowers: unfollowersText(row.metricKey, c.unfollowersWeek, c.unfollowersMonth),
    removed: c.removed ?? null,
    removedMonth: c.removedMonth ?? null,
    source: c.source || null,
    // A missing monthly number has the weekly one's reason.
    notes: [...c.weekly.notes, ...(c.monthly.value == null ? [] : c.monthly.notes), ...(c.extraNotes || []), ...(c.notes || [])].filter(Boolean),
    ...(row.extra && { extra: true }),
    ...(row.part && { part: true }),
  };
}

const NO_TARGET = { min: null, max: null, display: "" };

/** A row the sheet doesn't have, for the block that `base` belongs to. */
function addedRow(base, metricKey, metricLabel, part = false) {
  return {
    ...base,
    id: `${base.brandKey}__${base.platform}__${metricKey}`,
    metricKey,
    metricLabel,
    weekly: NO_TARGET,
    monthly: NO_TARGET,
    quarter: NO_TARGET,
    yearEnd: NO_TARGET,
    extra: true,
    part,
  };
}

/**
 * The sheet's rows, block by block, each block followed by the rows the
 * report adds: engagement's average per post and four parts under Engagement, then posts by format.
 * Added rows carry `extra: true`; the sheet sync leaves them out.
 * @param {object[]} sheetRows  parsed Target Dashboard rows
 * @param {Record<string, { ig: object|null, yt: object|null }>} brands  by brandKey
 */
export function buildTargetReport({ sheetRows, brands }) {
  const blocks = new Map();
  for (const row of sheetRows.filter((r) => brands[r.brandKey])) {
    const key = `${row.brandKey}:${row.platform}`;
    blocks.set(key, [...(blocks.get(key) || []), row]);
  }
  return [...blocks.values()].flatMap((block) => {
    const { ig, yt } = brands[block[0].brandKey];
    const platform = block[0].platform;
    const parts = () =>
      ENGAGEMENT_PARTS.map(([key, label]) => toReportRow(addedRow(block[0], key, label, true), engagementCells(key, ig)));
    const missing = platform === "youtube" ? (yt ? null : igMissing(null)) : igMissing(ig);
    const content = platform === "youtube" ? yt?.content : ig?.content;
    const contentRows = CONTENT_ROWS[platform] || [];
    const out = [];
    for (const row of block) {
      if (row.metricKey === POSTING_ROWS[platform]?.[0]) {
        out.push(toReportRow(row, contentCells(contentRows.map(([, , format]) => format), content, missing)));
        continue;
      }
      out.push(toReportRow(row, platform === "youtube" ? youtubeCells(row, yt) : instagramCells(row, ig)));
      if (platform === "instagram" && row.metricKey === "engagement") out.push(...parts());
    }
    if (platform === "instagram" && !block.some((r) => r.metricKey === "engagement")) out.push(...parts());
    for (const [key, label, format] of contentRows) {
      out.push(toReportRow(addedRow(block[0], key, label), contentCells([format], content, missing)));
    }
    return out;
  });
}

// YouTube doesn't say which likes came from ads, so it has views only.
const BOOSTED_ROWS = { "instagram:impressions": "views", "instagram:likes": "likes", "youtube:views": "views" };

/** Views and likes left out of each block because they came from boosts. */
export function boostedTotals(rows) {
  const blocks = new Map();
  for (const row of rows) {
    const name = BOOSTED_ROWS[`${row.platform}:${row.metricKey}`];
    if (!name) continue;
    const key = `${row.brandKey}:${row.platform}`;
    const block = blocks.get(key) || { brandKey: row.brandKey, platform: row.platform };
    blocks.set(key, { ...block, [name]: { weekly: row.removed, monthly: row.removedMonth } });
  }
  // Nothing boosted, or nothing known: no numbers to show.
  return [...blocks.values()].filter((b) => [b.views, b.likes].some((v) => v?.weekly || v?.monthly));
}

/** The same numbers as lines for the sheet's Boosted post cell. */
export function describeBoostedTotals(totals) {
  return [["views", totals?.views], ["likes", totals?.likes]]
    .filter(([, v]) => v)
    .map(([name, v]) => `Boosted ${name}: weekly ${v.weekly ?? "not available"}, monthly ${v.monthly ?? "not available"}`);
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
