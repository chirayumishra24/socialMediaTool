import { test } from "node:test";
import assert from "node:assert/strict";
import {
  summarizeDailyValues,
  latestPeriodValue,
  summarizeFacebookPosts,
  buildFacebookSheets,
} from "../src/lib/meta/facebook-metrics.js";

const NOW = new Date("2026-12-14T12:00:00Z");
const day = (date, value) => ({ value, end_time: `${date}T08:00:00+0000` });

test("summarizeDailyValues sums 7/28-day windows and skips days Meta did not return", () => {
  const values = [day("2026-11-20", 100), day("2026-12-10", 5), day("2026-12-13", 7), { value: null, end_time: "2026-12-14T08:00:00+0000" }];
  const s = summarizeDailyValues(values, NOW);
  assert.deepEqual(s.daily.map((d) => d.date), ["2026-11-19", "2026-12-09", "2026-12-12"]);
  assert.equal(s.last7, 12);
  assert.equal(s.last28, 112);
});

test("summarizeDailyValues gives null totals, not 0, when Meta returned nothing", () => {
  const s = summarizeDailyValues([], NOW);
  assert.equal(s.last7, null);
  assert.equal(s.last28, null);
});

test("latestPeriodValue reads the newest measured value", () => {
  assert.equal(latestPeriodValue([{ value: 40 }, { value: 55 }]), 55);
  assert.equal(latestPeriodValue([{ value: 40 }, { value: null }]), 40);
  assert.equal(latestPeriodValue(undefined), null);
});

test("summarizeFacebookPosts averages engagement and ranks top posts", () => {
  const s = summarizeFacebookPosts([
    { id: "a", reactions: 10, comments: 2, shares: 1, engagement: 13, contentType: "Photo" },
    { id: "b", reactions: 30, comments: 4, shares: 3, engagement: 37, contentType: "Video" },
  ]);
  assert.equal(s.postsAnalyzed, 2);
  assert.equal(s.avgReactions, 20);
  assert.equal(s.topPosts[0].id, "b");
  assert.equal(summarizeFacebookPosts([]).avgReactions, null);
});

test("buildFacebookSheets writes Meta's reason for a refused metric instead of 0", () => {
  const sheets = buildFacebookSheets({
    pageName: "CCIS",
    overview: {
      profile: { followers: 1200 },
      metrics: { page_media_view: { last7: 900, last28: 4000, daily: [{ date: "2026-12-12", value: 150 }] } },
      metricErrors: { page_views_total: { message: "Meta refused this metric" } },
      posts: { postsAnalyzed: 0 },
      recentPosts: [],
    },
  });
  const summary = sheets.find((s) => s.name === "FB Summary").rows;
  assert.deepEqual(summary[1], ["Page", "CCIS", "", ""]);
  const views = summary.find((r) => r[0] === "Views");
  assert.deepEqual(views.slice(0, 3), ["Views", 900, 4000]);
  const visits = summary.find((r) => r[0] === "Page visits");
  assert.deepEqual(visits, ["Page visits", "Not available", "Not available", "Meta refused this metric"]);
  assert.ok(sheets.some((s) => s.name === "FB Daily"));
  assert.ok(!sheets.some((s) => s.name === "FB Posts"), "no posts sheet without posts");
});
