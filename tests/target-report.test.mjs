import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addAccountBranches,
  addMissingBranches,
  addPostingTargets,
  adToBoost,
  averagePerPost,
  boostOverlaps,
  boostedTotals,
  buildTargetReport,
  countFormats,
  instagramFormat,
  describeBoost,
  describeBoostedTotals,
  excludeBoosted,
  followerChange,
  hasActiveBoost,
  mergeBoosts,
  organicInWindow,
  lastFullMonth,
  mergeTotals,
  resolveReportWindows,
  splitRange,
  splitFollowFlow,
  splitPaid,
  splitPaidByMetric,
  studioMismatch,
  sumPostEngagement,
  targetDifference,
} from "../src/lib/target-report.js";
import { applyRevisedTargets, getTargetSheetCsvUrl, matchAccountForBrandKey, parseTargetDashboardCsv } from "../src/lib/targets-sheet.js";

const NOW = new Date("2026-12-15T06:00:00Z"); // a Tuesday
const WEEK = { startDate: "2026-12-07", endDate: "2026-12-13" };
const TODAY = "2026-12-15";
const POSTS = [
  { id: "111", permalink: "https://www.instagram.com/reel/AAA/", caption: "Annual day\nmore", timestamp: "2026-12-01T10:00:00+0000" },
  { id: "222", permalink: "https://www.instagram.com/p/BBB/", caption: "Open house", timestamp: "2026-12-09T10:00:00+0000" },
];
const breakdown = (value, pairs) => ({
  data: [{ total_value: { value, breakdowns: [{ results: pairs.map(([d, v]) => ({ dimension_values: [d], value: v })) }] } }],
});

test("resolveReportWindows defaults to the last complete Monday-Sunday week and the month before it", () => {
  const w = resolveReportWindows(null, NOW);
  assert.deepEqual([w.week.startDate, w.week.endDate, w.week.complete], ["2026-12-07", "2026-12-13", true]);
  assert.deepEqual([w.month.startDate, w.month.endDate, w.month.label], ["2026-11-01", "2026-11-30", "Nov 1 – 30, 2026"]);
  assert.equal(resolveReportWindows("2026-12-15", NOW).week.complete, false);
  assert.equal(resolveReportWindows("2026-12-25", NOW), null);
  assert.equal(resolveReportWindows("nonsense", NOW), null);
});

test("lastFullMonth is the calendar month that is over by the week's end and by yesterday", () => {
  const month = (end, today) => [lastFullMonth(end, today).startDate, lastFullMonth(end, today).endDate];
  assert.deepEqual(month("2026-12-20", "2026-12-23"), ["2026-11-01", "2026-11-30"]);
  // A week ending on a month's last day reports that month, once it is over.
  assert.deepEqual(month("2026-11-30", "2026-12-23"), ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(month("2027-01-03", "2027-01-01"), ["2026-12-01", "2026-12-31"]);
  assert.deepEqual(month("2027-01-03", "2026-12-31"), ["2026-11-01", "2026-11-30"]);
  assert.deepEqual(month("2028-03-05", "2028-03-10"), ["2028-02-01", "2028-02-29"]);
});

test("splitRange keeps each part within Meta's limit and covers every day once", () => {
  assert.deepEqual(splitRange({ startDate: "2026-12-07", endDate: "2026-12-13" }), [{ startDate: "2026-12-07", endDate: "2026-12-13" }]);
  assert.deepEqual(splitRange({ startDate: "2026-10-01", endDate: "2026-10-31" }), [
    { startDate: "2026-10-01", endDate: "2026-10-28" },
    { startDate: "2026-10-29", endDate: "2026-10-31" },
  ]);
  assert.equal(splitRange({ startDate: "2026-02-01", endDate: "2026-02-28" }).length, 1);
});

test("mergeTotals adds parts up as one total, by metric and by breakdown", () => {
  const part = (views, ad, likes) => ({
    data: [
      { name: "views", total_value: { value: views, breakdowns: [{ results: [{ dimension_values: ["REEL"], value: views - ad }, ...(ad ? [{ dimension_values: ["AD"], value: ad }] : [])] }] } },
      { name: "likes", total_value: { value: likes } },
    ],
  });
  const merged = splitPaidByMetric(mergeTotals([part(1000, 300, 40), part(200, 0, 5)]));
  assert.deepEqual(merged, { views: { total: 1200, paid: 300 }, likes: { total: 45, paid: null } });
  // A part Meta sent without a number makes the whole total unknown, not smaller.
  assert.equal(splitPaid(mergeTotals([breakdown(10, [["REEL", 10]]), { data: [{}] }])).total, null);
  const single = breakdown(5, [["REEL", 5]]);
  assert.equal(mergeTotals([single]), single);
});

test("splitPaid takes AD as paid and says null when Meta sent no breakdown", () => {
  assert.deepEqual(splitPaid(breakdown(1000, [["REEL", 600], ["AD", 400]])), { total: 1000, paid: 400 });
  assert.deepEqual(splitPaid(breakdown(600, [["REEL", 600]])), { total: 600, paid: 0 });
  assert.deepEqual(splitPaid({ data: [{ total_value: { value: 50 } }] }), { total: 50, paid: null });
  assert.deepEqual(splitPaid(null), { total: null, paid: null });
});

test("splitFollowFlow separates follows from unfollows", () => {
  assert.deepEqual(splitFollowFlow(breakdown(60, [["FOLLOWER", 46], ["NON_FOLLOWER", 14]])), { followed: 46, unfollowed: 14 });
  assert.deepEqual(splitFollowFlow(null), { followed: null, unfollowed: null });
});

test("adToBoost reads dates and drops other branches' ads and ads that never ran", () => {
  const ad = (over = {}) => ({
    effective_status: "ACTIVE",
    created_time: "2026-12-08T09:00:00+0000",
    updated_time: "2026-12-10T09:00:00+0000",
    adset: { start_time: "2026-12-08T09:00:00+0000", end_time: "2026-12-11T09:00:00+0000" },
    creative: { source_instagram_media_id: "111" },
    ...over,
  });
  // Meta leaves a finished ad ACTIVE; its ad set end date says it is over.
  assert.deepEqual(adToBoost(ad(), POSTS, NOW), {
    mediaId: "111",
    permalink: POSTS[0].permalink,
    startDate: "2026-12-08",
    endDate: "2026-12-11",
    running: false,
  });
  const open = adToBoost(ad({ adset: { start_time: "2026-11-01T00:00:00+0000" } }), POSTS, NOW);
  assert.deepEqual([open.startDate, open.endDate, open.running], ["2026-12-08", null, true]);
  assert.equal(adToBoost(ad({ effective_status: "PAUSED" }), POSTS, NOW).endDate, "2026-12-10");
  const byLink = adToBoost(ad({ creative: { instagram_permalink_url: "https://www.instagram.com/skillizee/p/BBB/?x=1" } }), POSTS, NOW);
  assert.equal(byLink.mediaId, "222");
  assert.equal(adToBoost(ad({ creative: { source_instagram_media_id: "999" } }), POSTS, NOW), null);
  assert.equal(adToBoost(ad({ effective_status: "DISAPPROVED" }), POSTS, NOW), null);
});

test("hasActiveBoost accepts both list shapes and ignores finished ads", () => {
  assert.equal(hasActiveBoost({ boost_ads_list: [{ ad_id: "1", ad_status: "ACTIVE" }] }), true);
  assert.equal(hasActiveBoost({ boost_ads_list: { data: [{ ad_id: "1" }] } }), true);
  assert.equal(hasActiveBoost({ boost_ads_list: [{ ad_id: "1", ad_status: "INACTIVE" }] }), false);
  assert.equal(hasActiveBoost({}), false);
});

test("mergeBoosts keeps one record per post; ad dates beat days seen", () => {
  const history = [
    { date: "2026-12-09", boosts: [{ mediaId: "111" }, { mediaId: "222" }] },
    { date: "2026-12-10", boosts: [{ mediaId: "222" }] },
  ];
  const ads = [{ mediaId: "111", startDate: "2026-12-08", endDate: "2026-12-11", running: false }];
  const boosts = mergeBoosts({ ads, history, posts: POSTS, today: TODAY });
  const by = Object.fromEntries(boosts.map((b) => [b.mediaId, b]));
  assert.equal(boosts.length, 2);
  assert.deepEqual([by[111].startDate, by[111].endDate, by[111].exactDates, by[111].title], ["2026-12-08", "2026-12-11", true, "Annual day"]);
  assert.deepEqual([by[222].startDate, by[222].endDate, by[222].exactDates], ["2026-12-09", "2026-12-10", false]);
  assert.equal(describeBoost(by[111]), "Annual day — 8 Dec 2026 to 11 Dec 2026 https://www.instagram.com/reel/AAA/");

  // Meta's live list can still name an ad that has ended.
  const [ended] = mergeBoosts({ ads, active: [{ mediaId: "111" }], posts: POSTS, today: TODAY });
  assert.deepEqual([ended.running, ended.endDate], [false, "2026-12-11"]);

  const [live] = mergeBoosts({ active: [{ mediaId: "222" }], history, posts: [POSTS[1]], today: TODAY }).filter((b) => b.mediaId === "222");
  assert.deepEqual([live.startDate, live.running, live.endDate], ["2026-12-09", true, null]);
  assert.match(describeBoost(live), /since 9 Dec 2026 or earlier, still running/);
});

test("boostOverlaps compares whole days", () => {
  const b = (startDate, endDate, running = false) => ({ startDate, endDate, running });
  assert.equal(boostOverlaps(b("2026-12-01", "2026-12-06"), WEEK), false);
  assert.equal(boostOverlaps(b("2026-12-01", "2026-12-07"), WEEK), true);
  assert.equal(boostOverlaps(b("2026-12-14", null, true), WEEK), false);
  assert.equal(boostOverlaps(b("2026-12-01", null, true), WEEK), true);
});

test("organicInWindow is the lifetime difference, and null without a baseline", () => {
  const history = [
    { date: "2026-12-06", posts: { 111: { views: 100, interactions: 10 } } },
    { date: "2026-12-13", posts: { 111: { views: 350, interactions: 25 }, 222: { views: 80, interactions: 8 } } },
  ];
  const boost = (p) => ({ mediaId: p.id, publishedAt: p.timestamp });
  const pick = (o) => ({ views: o.views, interactions: o.interactions });
  assert.deepEqual(pick(organicInWindow(boost(POSTS[0]), WEEK, history, null, TODAY)), { views: 250, interactions: 15 });
  assert.deepEqual(pick(organicInWindow(boost(POSTS[1]), WEEK, history, null, TODAY)), { views: 80, interactions: 8 });
  assert.deepEqual(pick(organicInWindow(boost(POSTS[0]), WEEK, history.slice(1), null, TODAY)), { views: null, interactions: null });
  // Snapshots from before likes were saved leave likes unknown, never 0.
  assert.equal(organicInWindow(boost(POSTS[0]), WEEK, history, null, TODAY).likes, null);
  assert.equal(organicInWindow(boost(POSTS[1]), WEEK, [], { likes: 9 }, "2026-12-14").likes, 9);
  // Two days after the week, the live number already includes later days.
  const live = { views: 500, interactions: 50 };
  assert.equal(organicInWindow(boost(POSTS[1]), WEEK, [], live, TODAY).views, null);
  assert.equal(organicInWindow(boost(POSTS[1]), WEEK, [], live, "2026-12-14").views, 500);
});

test("excludeBoosted removes paid and organic parts and says what it couldn't remove", () => {
  const known = [{ organic: { views: 250 } }];
  assert.deepEqual(excludeBoosted({ total: 5000, paid: 1500 }, known, "views"), { value: 3250, removed: 1750, notes: [] });
  const unknown = excludeBoosted({ total: 5000, paid: 1500 }, [{ organic: { views: null } }], "views");
  assert.equal(unknown.value, 3500);
  assert.match(unknown.notes[0], /organic part of 1 boosted post isn't known/);
  assert.match(excludeBoosted({ total: 5000, paid: null }, [], "views").notes[0], /may still be included/);
  assert.equal(excludeBoosted({ total: null, paid: null }, [], "views").value, null);
});

test("followerChange prefers saved totals, then follows minus unfollows, then the series", () => {
  const history = [{ date: "2026-12-06", followers: 2000 }, { date: "2026-12-13", followers: 2046 }];
  const flow = { followed: 60, unfollowed: 20 };
  const base = { window: WEEK, history: [], flow: null, series: [], currentFollowers: 2050, today: TODAY };
  assert.equal(followerChange({ ...base, history, flow }).net, 46);
  assert.equal(followerChange({ ...base, flow }).net, 40);
  const series = ["07", "08", "09", "10", "11", "12"].map((d) => ({ date: `2026-12-${d}`, value: 5 }));
  const partial = followerChange({ ...base, series });
  assert.equal(partial.net, 30);
  assert.match(partial.note, /6 of 7 days/);
  assert.equal(followerChange({ ...base, series: series.slice(0, 3) }).net, null);
});

test("buildTargetReport fills each metric, keeps missing values null and compares targets", () => {
  const sheetRows = parseTargetDashboardCsv(
    [
      ",Brand,Metric,Weekly Target,Monthly Target,3-Month Target,Year-End Target",
      ",CCIS - Instagram,FOLLOWERS  Growth,100,500,,",
      ",,Impressions,5k,20k,,",
      ",CCIS - YouTube,Views,1500,8000-10000,,",
      ",,Likes,40,150-200,,",
    ].join("\n")
  );
  const ig = {
    connected: true,
    followers: { week: { net: 46, pct: 1.664, source: "x" }, month: { net: null, pct: null, source: "no data" } },
    flow: { week: { followed: 60, unfollowed: 14 }, month: { followed: null, unfollowed: null } },
    views: { week: { total: 6000, paid: 1000 }, month: { total: 20000, paid: 1000 } },
    interactions: { week: { total: 1, paid: 0 }, month: { total: 1, paid: 0 } },
    weekBoosts: [],
    monthBoosts: [{ organic: { views: 500 } }, { organic: { views: null } }],
  };
  const yt = { week: { views: 1000, likes: null, paidViews: 100 }, month: { views: 4000, likes: null, paidViews: 300 }, reason: "not yet", note: "runs to 2026-12-11" };
  const report = buildTargetReport({ sheetRows, brands: { ccis: { ig, yt } } });
  const byId = (id) => report.find((r) => r.id === `ccis__${id}`);
  const [followers, views, ytViews, likes] = ["instagram__followers_growth", "instagram__impressions", "youtube__views", "youtube__likes"].map(byId);

  assert.equal(followers.weekly.display, "46 (+1.66%)");
  assert.equal(followers.unfollowers, "Weekly: 14\nMonthly: Not available");
  assert.equal(views.unfollowers, "");
  assert.equal(followers.monthly.value, null);
  assert.equal(followers.sheetBrand, "CCIS - Instagram");
  // Both periods leave boosts out, and say how much that was.
  assert.deepEqual([views.weekly.value, views.weekly.progress.pct, views.removed], [5000, 100, 1000]);
  assert.deepEqual([views.monthly.value, views.removedMonth], [18500, 1500]);
  assert.match(views.notes[0], /^Monthly: .*1 boosted post isn't known/);
  assert.deepEqual([ytViews.monthly.value, ytViews.removedMonth], [3700, 300]);
  assert.deepEqual([ytViews.weekly.value, ytViews.removed, ytViews.weekly.notes], [900, 100, ["runs to 2026-12-11"]]);
  assert.deepEqual([likes.weekly.value, likes.weekly.progress.status], [null, "no-data"]);
  // Achieved minus the target, with no percentage.
  assert.deepEqual([followers.weekly.value, followers.weekly.difference], [46, -54]);
  assert.equal(likes.weekly.difference, null);
});

test("boostedTotals shows what was left out, and nothing when nothing was", () => {
  const row = (platform, metricKey, removed, removedMonth, brandKey = "ccis") => ({ brandKey, platform, metricKey, removed, removedMonth });
  const totals = boostedTotals([
    row("instagram", "impressions", 3500, 9000), row("instagram", "engagement", 200, 400), row("instagram", "likes", 120, null),
    row("youtube", "views", null, null), row("youtube", "likes", null, null),
    row("instagram", "impressions", 0, 0, "ccws"), row("instagram", "likes", 0, 0, "ccws"),
  ]);
  assert.deepEqual(totals, [
    { brandKey: "ccis", platform: "instagram", views: { weekly: 3500, monthly: 9000 }, likes: { weekly: 120, monthly: null } },
  ]);
  assert.deepEqual(describeBoostedTotals(totals[0]), ["Boosted views: weekly 3500, monthly 9000", "Boosted likes: weekly 120, monthly not available"]);
  assert.deepEqual(describeBoostedTotals(undefined), []);
});

test("splitPaidByMetric splits each metric of one call", () => {
  const entry = (name, value, ad) => ({ name, total_value: { value, breakdowns: [{ results: [{ dimension_values: ["AD"], value: ad }, { dimension_values: ["REEL"], value: value - ad }] }] } });
  assert.deepEqual(splitPaidByMetric({ data: [entry("likes", 100, 10), entry("saves", 5, 0)] }), {
    likes: { total: 100, paid: 10 },
    saves: { total: 5, paid: 0 },
  });
  assert.deepEqual(splitPaidByMetric(null), {});
});

test("posts are counted by format, and not at all when the list may be cut short", () => {
  assert.deepEqual(
    [
      { media_product_type: "REELS", media_type: "VIDEO" },
      { media_product_type: "FEED", media_type: "CAROUSEL_ALBUM" },
      { media_product_type: "FEED", media_type: "IMAGE" },
      { media_product_type: "STORY", media_type: "IMAGE" },
    ].map(instagramFormat),
    ["reel", "carousel", "static", null]
  );
  const posts = [
    { t: "2026-12-08T10:00:00+0000", f: "reel" },
    { t: "2026-12-13T23:00:00+0000", f: "reel" },
    { t: "2026-12-10T10:00:00+0000", f: "static" },
    { t: "2026-12-14T01:00:00+0000", f: "reel" },
    { t: "2026-11-30T10:00:00+0000", f: "carousel" },
  ];
  const opts = { formats: ["reel", "carousel", "static"], formatOf: (p) => p.f, dateOf: (p) => p.t, limit: 100 };
  assert.deepEqual(countFormats(posts, WEEK, opts), { reel: 2, carousel: 0, static: 1 });
  // Five listed, five allowed, none older than the window: can't tell.
  assert.deepEqual(countFormats(posts.slice(0, 4), WEEK, { ...opts, limit: 4 }), { reel: null, carousel: null, static: null });
  assert.equal(countFormats(posts, WEEK, { ...opts, limit: 5 }).reel, 2);
});

test("averagePerPost leaves boosted posts out and skips unknown numbers", () => {
  const items = [
    { views: 100, likes: 10, comments: null, saves: 1, shares: 0 },
    { views: 301, likes: 20, comments: 4, saves: null, shares: 2 },
    { views: 9000, likes: 900, comments: 90, saves: 90, shares: 90, boosted: true },
  ];
  assert.deepEqual(averagePerPost(items, "instagram"), { posts: 2, values: { views: 201, likes: 15, comments: 4, saves: 1, shares: 1 } });
  assert.deepEqual(averagePerPost([], "youtube"), { posts: 0, values: { views: null, likes: null, comments: null } });
});

test("sumPostEngagement needs every post's number, and has no average without posts", () => {
  const known = { interactions: 5, likes: 4, comments: 1, saves: 0, shares: 0 };
  assert.deepEqual(sumPostEngagement([known, { ...known, saves: null }]), { boosted: 0, posts: 2, interactions: 10, average: 5, likes: 8, comments: 2, saves: null, shares_reposts: 0 });
  assert.deepEqual(sumPostEngagement([]), { boosted: 0, posts: 0, interactions: 0, average: null, likes: 0, comments: 0, saves: 0, shares_reposts: 0 });
  assert.equal(sumPostEngagement([known, { ...known, interactions: null }]).average, null);
});

test("targetDifference is achieved minus the lowest target", () => {
  assert.equal(targetDifference(8500, { min: 8000, max: 10000 }), 500);
  assert.equal(targetDifference(null, { min: 8000 }), null);
  assert.equal(targetDifference(5, { min: null }), null);
});

test("buildTargetReport splits engagement under its row and counts posts per block", () => {
  const sheetRows = parseTargetDashboardCsv(
    [
      ",Brand,Metric,Weekly Target,Monthly Target,3-Month Target,Year-End Target",
      ",CCIS - Instagram,FOLLOWERS  Growth,100,500,,",
      ",,Engagement,300,1200,,",
      ",,Impressions,5k,20k,,",
      ",CCIS - YouTube,Views,1500,8000,,",
    ].join("\n")
  );
  const split = (total, paid) => ({ total, paid });
  const post = (likes, comments, saves, shares, boosted = false) => ({ likes, comments, saves, shares, interactions: likes + comments + saves + shares, boosted });
  const ig = {
    connected: true,
    followers: { week: { net: 1, pct: null }, month: { net: 2, pct: null } },
    flow: { week: {}, month: {} },
    views: { week: split(10, 0), month: split(20, 0) },
    interactions: { week: split(100, 10), month: split(200, 10) },
    parts: {
      week: { likes: split(60, 6), comments: split(10, 1), saves: split(5, 0), shares: split(20, 3) },
      month: { likes: split(120, 6), comments: split(20, 1), saves: split(10, 0), shares: split(40, 3) },
    },
    engagement: { week: sumPostEngagement([post(20, 2, 1, 4), post(11, 0, 0, 3), post(900, 90, 9, 9, true)]), month: null, monthNote: "too many" },
    content: { week: { reel: 2, carousel: 1, static: 0 }, month: { reel: null, carousel: null, static: null }, monthNote: "too many" },
    weekBoosts: [],
    monthBoosts: [],
  };
  const yt = { week: { views: 1 }, month: { views: 2 }, content: { week: { long: 1, short: 3 }, month: { long: 4, short: 9 } } };
  const report = buildTargetReport({ sheetRows, brands: { ccis: { ig, yt } } });
  assert.deepEqual(report.map((r) => r.metricKey), [
    "followers_growth", "engagement", "average", "likes", "comments", "saves", "shares_reposts", "impressions",
    "reels", "carousels", "static_posts",
    "views", "long_videos", "shorts",
  ]);
  const row = (key) => report.find((r) => r.metricKey === key);
  // Only the week's own posts count, not the account's 100 interactions and 60 likes; the boosted one is left out.
  assert.deepEqual([row("engagement").weekly.value, row("engagement").weekly.difference], [41, -259]);
  // 41 over the 2 posts it counts, not over all 3.
  assert.deepEqual([row("average").weekly.value, row("average").metricLabel, row("average").part, row("average").extra], [21, "Avg. engagement per post", true, true]);
  const quiet = buildTargetReport({ sheetRows, brands: { ccis: { yt, ig: { ...ig, engagement: { week: sumPostEngagement([]), month: sumPostEngagement([]) } } } } });
  const none = quiet.find((r) => r.metricKey === "average");
  assert.deepEqual([none.weekly.value, none.notes], [null, ["No posts to average"]]);
  assert.deepEqual([row("likes").weekly.value, row("likes").removed, row("likes").monthly.value], [31, 6, null]);
  assert.deepEqual(row("likes").notes, ["1 boosted post left out", "too many"]);
  assert.equal(row("likes").part, true);
  assert.equal(row("likes").extra, true);
  assert.equal(row("engagement").extra, undefined);
  assert.equal(row("shares_reposts").weekly.value, 7);
  assert.deepEqual([row("reels").weekly.value, row("reels").monthly.value, row("reels").notes], [2, null, ["too many"]]);
  assert.deepEqual([row("shorts").weekly.value, row("shorts").monthly.value, row("shorts").targets.weekly], [3, 9, ""]);
  assert.equal(row("reels").weekly.difference, null);
});

test("added rows say why they are empty when Instagram isn't connected", () => {
  const sheetRows = parseTargetDashboardCsv(",Brand,Metric,Weekly Target\n,CCIS - Instagram,Impressions,5k");
  const report = buildTargetReport({ sheetRows, brands: { ccis: { ig: { connected: false, reason: "Instagram isn't connected" }, yt: null } } });
  assert.equal(report.length, 1 + 5 + 3);
  for (const r of report) assert.deepEqual([r.weekly.value, r.notes], [null, ["Instagram isn't connected"]]);
});

test("addMissingBranches gives CCWS the CCIS targets until the sheet has its own", () => {
  const ccis = parseTargetDashboardCsv(
    ",Brand,Metric,Weekly Target,Monthly Target\n,CCIS - Instagram,Impressions,5k,20k\n,,Engagement,1500,6000\n,CCIS - YouTube,Views,800,3000"
  );
  const rows = addMissingBranches(ccis);
  const ccws = rows.slice(ccis.length);
  assert.deepEqual(ccws.map((r) => r.id), ["ccws__instagram__impressions", "ccws__instagram__engagement", "ccws__youtube__views"]);
  assert.deepEqual(ccws.map((r) => [r.brandLabel, r.sectionTitle, r.weekly.display, r.monthly.display]), [
    ["CCWS", "CCWS - Instagram", "5k", "20k"],
    ["CCWS", "CCWS - Instagram", "1500", "6000"],
    ["CCWS", "CCWS - YouTube", "800", "3000"],
  ]);
  assert.deepEqual(ccis.map((r) => r.brandKey), ["ccis", "ccis", "ccis"], "CCIS rows are left as they are");
  const [report] = buildTargetReport({ sheetRows: ccws.slice(0, 1), brands: { ccws: { ig: { connected: false, reason: "Instagram isn't connected" }, yt: null } } });
  assert.deepEqual([report.brandKey, report.targets.weekly, report.weekly.value], ["ccws", "5k", null]);

  // A platform CCIS has no rows for gets target-less rows.
  const igOnly = addMissingBranches(ccis.slice(0, 1)).slice(1);
  assert.deepEqual(igOnly.map((r) => [r.id, r.weekly.display]), [
    ["ccws__instagram__impressions", "5k"],
    ["ccws__youtube__subscribers", ""], ["ccws__youtube__views", ""], ["ccws__youtube__likes", ""],
  ]);

  // The sheet's own CCWS rows win, platform by platform.
  const own = parseTargetDashboardCsv(",Brand,Metric,Weekly Target\n,CCWS - Instagram,Impressions,9k");
  const mixed = addMissingBranches([...ccis, ...own]).filter((r) => r.brandKey === "ccws");
  assert.deepEqual(mixed.map((r) => [r.id, r.weekly.display]), [["ccws__instagram__impressions", "9k"], ["ccws__youtube__views", "800"]]);
});

test("weekly posting targets count posts of every format, and the sheet's own row wins", () => {
  const sheet = parseTargetDashboardCsv(
    ",Brand,Metric,Weekly Target\n,CCIS - Instagram,Impressions,5k\n,CCIS - YouTube,Video views,800\n,SkilliZee- Instagram,Impressions,5k\n,,Posts,5\n,SkilliZee- YouTube,Views,1500\n,Lata ma'am - Instagram,Impressions,9k\n,Lata ma'am - Youtube,Views,2500"
  );
  const rows = addMissingBranches(addPostingTargets(sheet));
  const targets = rows.filter((r) => ["posts", "videos"].includes(r.metricKey)).map((r) => [r.id, r.weekly.display, r.monthly.display]);
  assert.deepEqual(targets, [
    ["skillizee__instagram__posts", "5", ""],
    ["ccis__instagram__posts", "4", ""], ["ccis__youtube__videos", "3", ""],
    ["skillizee__youtube__videos", "3", ""],
    ["lata-maam__instagram__posts", "2", ""], ["lata-maam__youtube__videos", "1", ""],
    ["ccws__instagram__posts", "4", ""], ["ccws__youtube__videos", "3", ""],
  ]);
  assert.deepEqual(addPostingTargets([]), []);

  const ig = { connected: false, reason: "Instagram isn't connected" };
  const yt = { week: null, month: null, reason: "Down", content: { week: { long: 1, short: 1 }, month: { long: 4, short: null }, monthNote: "too many" } };
  const report = buildTargetReport({ sheetRows: rows, brands: { ccis: { ig, yt } } });
  const row = (key) => report.find((r) => r.metricKey === key);
  assert.deepEqual([row("videos").weekly.value, row("videos").weekly.difference, row("videos").monthly.value, row("videos").notes], [2, -1, null, ["too many"]]);
  assert.deepEqual([row("posts").weekly.value, row("posts").notes], [null, ["Instagram isn't connected"]]);
  // Not in the sheet, so the sheet sync leaves it out.
  assert.equal(row("videos").extra, true);
});

test("CCIS engagement uses the agreed targets until the sheet is changed, and CCWS follows", () => {
  const read = (weekly, monthly) => {
    const sheet = `,Brand,Metric,Weekly Target,Monthly Target\n,CCIS - Instagram,Engagement,${weekly},${monthly}\n,,Impressions,4k,15k\n,SkilliZee- Instagram,Engagement,4k,15k`;
    return addMissingBranches(applyRevisedTargets(parseTargetDashboardCsv(sheet)))
      .filter((r) => r.platform === "instagram")
      .map((r) => [r.brandKey, r.metricKey, r.weekly.min, r.monthly.min]);
  };
  assert.deepEqual(read("4k", "15k"), [
    ["ccis", "engagement", 800, 3000], ["ccis", "impressions", 4000, 15000], ["skillizee", "engagement", 4000, 15000],
    ["ccws", "engagement", 800, 3000], ["ccws", "impressions", 4000, 15000],
  ]);
  assert.deepEqual(read("900", "15k")[0], ["ccis", "engagement", 900, 3000]);
  const [lata] = applyRevisedTargets(parseTargetDashboardCsv(",Brand,Metric,Weekly Target,Monthly Target\n,Lata ma'am - Instagram,Engagement,2k,5k"));
  assert.deepEqual([lata.weekly.min, lata.monthly.min], [500, 1250]);
});

test("addAccountBranches puts accounts added in Admin on the report, without targets", () => {
  const sheet = parseTargetDashboardCsv(",Brand,Metric,Weekly Target\n,CCIS - Instagram,Impressions,5k");
  const rows = addAccountBranches(sheet, [
    { id: "new-school", name: "New School", youtube: true },
    { id: "ig-only", name: "IG Only", youtube: false },
  ]);
  assert.equal(rows[0], sheet[0]);
  assert.deepEqual(rows.slice(1).map((r) => [r.id, r.brandLabel, r.sectionTitle, r.weekly.display]), [
    ["new-school__instagram__followers_growth", "New School", "New School - Instagram", ""],
    ["new-school__instagram__impressions", "New School", "New School - Instagram", ""],
    ["new-school__instagram__engagement", "New School", "New School - Instagram", ""],
    ["new-school__youtube__subscribers", "New School", "New School - YouTube", ""],
    ["new-school__youtube__views", "New School", "New School - YouTube", ""],
    ["new-school__youtube__likes", "New School", "New School - YouTube", ""],
    ["ig-only__instagram__followers_growth", "IG Only", "IG Only - Instagram", ""],
    ["ig-only__instagram__impressions", "IG Only", "IG Only - Instagram", ""],
    ["ig-only__instagram__engagement", "IG Only", "IG Only - Instagram", ""],
  ]);
  const report = buildTargetReport({
    sheetRows: rows.filter((r) => r.brandKey === "ig-only"),
    brands: { "ig-only": { ig: { connected: false, reason: "Instagram isn't connected" }, yt: null } },
  });
  assert.ok(report.length >= 3);
  assert.deepEqual([report[0].brandKey, report[0].targets.weekly, report[0].weekly.value], ["ig-only", "", null]);
});

test("an account ticked \"same as CCIS\" gets the CCIS Instagram targets, not the YouTube ones", () => {
  const sheet = addPostingTargets(
    parseTargetDashboardCsv(
      ",Brand,Metric,Weekly Target,Monthly Target\n,CCIS - Instagram,Impressions,5k,20k\n,,Engagement,800,3000\n,CCIS - YouTube,Views,1500,6000"
    )
  );
  const account = { id: "playbox", name: "Playbox Preschool", youtube: true, ccisInstagramTargets: true };
  const added = addAccountBranches(sheet, [account]).slice(sheet.length);
  assert.deepEqual(added.map((r) => [r.id, r.brandLabel, r.sectionTitle, r.weekly.display, r.monthly.display]), [
    ["playbox__instagram__impressions", "Playbox Preschool", "Playbox Preschool - Instagram", "5k", "20k"],
    ["playbox__instagram__engagement", "Playbox Preschool", "Playbox Preschool - Instagram", "800", "3000"],
    ["playbox__instagram__posts", "Playbox Preschool", "Playbox Preschool - Instagram", "4", ""],
    ["playbox__youtube__subscribers", "Playbox Preschool", "Playbox Preschool - YouTube", "", ""],
    ["playbox__youtube__views", "Playbox Preschool", "Playbox Preschool - YouTube", "", ""],
    ["playbox__youtube__likes", "Playbox Preschool", "Playbox Preschool - YouTube", "", ""],
  ]);
  // No CCIS rows in the sheet: the account still shows, without targets.
  assert.deepEqual(addAccountBranches([], [{ ...account, youtube: false }]).map((r) => r.weekly.display), ["", "", ""]);
});

test("studioMismatch refuses a Studio login that belongs to another channel", () => {
  const own = "UC" + "a".repeat(22);
  const studio = { channelId: "UC" + "b".repeat(22), channelTitle: "Test channel" };
  const check = (youtubeChannel, channelId, s = studio) => studioMismatch({ studio: s, youtubeChannel, channelId });
  assert.equal(check("@school", own), 'YouTube Studio is connected to a different channel ("Test channel")');
  assert.match(check(own, null), /different channel/);
  assert.match(check("@school", null), /can't be checked/);
  assert.equal(check("@school", studio.channelId), null);
  // No channel set in Admin: the Studio login decides the channel. No login: nothing to refuse.
  assert.equal(check("", own), null);
  assert.equal(check("@school", own, null), null);
});

test("the sheet is read through the export endpoint, which keeps cells like 5k", () => {
  assert.match(getTargetSheetCsvUrl("ID", "7"), /\/d\/ID\/export\?format=csv&gid=7$/);
});

test("matchAccountForBrandKey finds the account for a sheet brand", () => {
  const accounts = [{ id: "ccis", name: "CCIS" }, { id: "ccws", name: "CCWS" }, { id: "lata", name: "Lata Ma'am" }];
  assert.equal(matchAccountForBrandKey("ccis", accounts).id, "ccis");
  assert.equal(matchAccountForBrandKey("lata-maam", accounts).id, "lata");
  assert.equal(matchAccountForBrandKey("other", accounts), null);
  const [row] = parseTargetDashboardCsv(",Brand,Metric,Weekly Target\n,CCWS - Instagram,Impressions,5k");
  assert.equal(row.brandKey, "ccws");
});
