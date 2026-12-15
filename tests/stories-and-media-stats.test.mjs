import { test } from "node:test";
import assert from "node:assert/strict";
import {
  storyDocId,
  parseStoryInsights,
  buildStoryRecord,
  filterStoriesByDate,
  summarizeStories,
  buildStoriesSheetRows,
} from "../src/lib/meta/stories-utils.js";
import { attachPostInsights } from "../src/lib/post-metrics.js";
import { attachVideoStats } from "../src/lib/youtube/video-stats.js";
import { buildInstagramSheets, buildYouTubeSheets } from "../src/lib/export/analytics-workbook.js";

test("story doc ids sort by publish time inside one account's range", () => {
  assert.equal(storyDocId("ccws", "2026-12-13T10:15:00+0000", "179"), "story_ccws_20261213T101500_179");
  assert.equal(storyDocId("ccws", "bad", "179"), null);
});

test("story insights keep only metrics Meta returned; missing stays null, not 0", () => {
  const insights = parseStoryInsights({ data: [{ name: "views", values: [{ value: 420 }] }, { name: "reach", total_value: { value: 300 } }, { name: "replies", values: [{ value: 0 }] }] });
  assert.deepEqual(insights, { views: 420, reach: 300, replies: 0 });
  const rec = buildStoryRecord("ccws", { id: 1, timestamp: "2026-12-13T10:15:00+0000", media_type: "VIDEO" }, insights, "2026-12-13T20:00:00Z");
  assert.equal(rec.storyId, "1");
  assert.equal(rec.metrics.replies, 0, "a measured zero stays zero");
  assert.equal(rec.metrics.shares, null);
});

test("stories filter by publish day and summarize only measured values", () => {
  const stories = [
    { timestamp: "2026-12-06T23:00:00+0000", metrics: { views: 999 } },
    { timestamp: "2026-12-07T08:00:00+0000", metrics: { views: 100, reach: 80, shares: null } },
    { timestamp: "2026-12-13T08:00:00+0000", metrics: { views: 50, reach: 40, shares: 2 } },
  ];
  const week = filterStoriesByDate(stories, "2026-12-07", "2026-12-13");
  assert.equal(week.length, 2);
  const s = summarizeStories(week);
  assert.equal(s.totals.views, 150);
  assert.equal(s.totals.shares, 2);
  assert.equal(s.averages.reach, 60);
  assert.equal(s.totals.replies, null);
  assert.equal(buildStoriesSheetRows(week)[0][2], 50, "newest story first");
});

test("attachPostInsights matches by id, then permalink, and leaves unmatched posts unknown", () => {
  const posts = [
    { id: "1", url: "https://www.instagram.com/p/AAA/", likes: 5 },
    { id: "x", url: "https://www.instagram.com/p/BBB/?igsh=1", likes: 3 },
    { id: "y", url: "https://www.instagram.com/p/CCC/", likes: 1 },
  ];
  const merged = attachPostInsights(posts, [
    { id: "1", permalink: "https://www.instagram.com/p/AAA/", measured: { views: 900, reach: 700, saves: 12, shares: 4 } },
    { id: "2", permalink: "https://www.instagram.com/p/BBB", measured: { views: 50, reach: null, saves: 0, shares: 1 } },
  ]);
  assert.deepEqual([merged[0].views, merged[0].saves], [900, 12]);
  assert.deepEqual([merged[1].views, merged[1].reach, merged[1].saves], [50, null, 0]);
  assert.equal(merged[2].views, undefined);
  assert.equal(attachPostInsights(posts, []), posts);
});

test("attachVideoStats: no-activity videos are 0, a failed query stays null", () => {
  const videos = [{ id: "a" }, { id: "b" }];
  const ok = attachVideoStats(videos, { connected: true, byId: { a: { shares: 7, impressions: 1200 } } });
  assert.deepEqual(ok.map((v) => [v.shares, v.impressions]), [[7, 1200], [0, 0]]);
  const noReach = attachVideoStats(videos, { connected: true, byId: { a: { shares: 7 } }, impressionsError: "Unknown metric" });
  assert.equal(noReach[0].impressions, null);
  assert.equal(attachVideoStats(videos, { connected: false, byId: {} })[0].shares, undefined);
});

test("Instagram workbook adds a Stories sheet, with a note when none were saved", () => {
  const base = { accountName: "CCWS", handle: "ccws", overview: null, posts: [], followers: null, exportedAt: "2026-12-15T09:00:00.000Z" };
  const none = buildInstagramSheets({ ...base, stories: [] });
  const sheet = none.find((s) => s.name === "Stories");
  assert.match(sheet.rows[1][0], /No stories saved/);
  const some = buildInstagramSheets({ ...base, stories: [{ timestamp: "2026-12-13T08:00:00Z", metrics: { views: 50, reach: 40 } }] });
  const summary = some.find((s) => s.name === "Summary").rows;
  assert.equal(summary.find((r) => r[0] === "Story views (total)")[1], 50);
  assert.ok(!buildInstagramSheets(base).some((s) => s.name === "Stories"), "no Stories sheet for a looked-up handle");
});

test("YouTube Videos sheet has Shares and Reach, explaining why they're missing", () => {
  const data = { channel: { title: "CCWS" }, recentVideos: [{ id: "a", title: "A", publishedAt: "2026-12-10T00:00:00Z", views: 10 }] };
  const offline = buildYouTubeSheets({ accountName: "CCWS", data, exportedAt: "2026-12-15T09:00:00.000Z" });
  const rows = offline.find((s) => s.name === "Videos").rows;
  assert.deepEqual(rows[0].slice(8, 10), ["Shares", "Reach (thumbnail impressions)"]);
  assert.match(rows[1][8], /Studio not connected/);
  const online = buildYouTubeSheets({
    accountName: "CCWS",
    data: { ...data, videoStats: { connected: true, byId: { a: { shares: 3 } }, impressionsError: "Unknown metric videoThumbnailImpressions" } },
    exportedAt: "2026-12-15T09:00:00.000Z",
  });
  const r = online.find((s) => s.name === "Videos").rows[1];
  assert.equal(r[8], 3);
  assert.match(r[9], /Unknown metric/);
});
