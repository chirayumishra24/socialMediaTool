import { test } from "node:test";
import assert from "node:assert/strict";
import {
  summarizePosts,
  rankPosts,
  weeklyInteractions,
  hashtagLift,
  bestPublishDay,
  summarizeFollowerSeries,
} from "../src/lib/post-metrics.js";

const post = (likes, comments, contentType, timestamp, hashtags = []) => ({ likes, comments, contentType, timestamp, hashtags });

// 2026-03-02 is a Monday.
const POSTS = [
  post(100, 10, "Reel / Video", "2026-03-02T10:00:00Z", ["#a", "#b"]),
  post(50, 5, "Carousel", "2026-03-03T10:00:00Z", ["#a"]),
  post(20, 0, "Static Image", "2026-03-09T10:00:00Z", ["#c"]),
  post(80, 20, "Reel / Video", "2026-03-09T12:00:00Z", ["#b", "#c"]),
];

test("summarizePosts sums measured fields only and never pads", () => {
  const s = summarizePosts(POSTS, 1000);
  assert.equal(s.postCount, 4);
  assert.equal(s.totalLikes, 250);
  assert.equal(s.totalComments, 35);
  assert.equal(s.totalInteractions, 285);
  assert.equal(s.avgInteractions, 71.25);
  assert.ok(Math.abs(s.engagementRate - 7.125) < 1e-9);
  assert.equal(s.topFormat.key, "reels");
  assert.equal(s.topFormat.avgInteractions, 105);
  assert.equal(s.since, "2026-03-02T10:00:00.000Z");
});

test("summarizePosts returns nulls, not placeholders, when data is missing", () => {
  const s = summarizePosts([], null);
  assert.equal(s.postCount, 0);
  assert.equal(s.avgInteractions, null);
  assert.equal(s.engagementRate, null);
  assert.equal(s.topFormat, null);
  assert.equal(s.since, null);
  assert.equal(summarizePosts(POSTS, 0).engagementRate, null, "unknown follower count");
});

test("rankPosts orders by interactions without mutating input", () => {
  const ranked = rankPosts(POSTS);
  assert.deepEqual(ranked.map((p) => p.likes), [100, 80, 50, 20]);
  assert.equal(POSTS[0].likes, 100);
});

test("weeklyInteractions buckets by publish week and format", () => {
  const weeks = weeklyInteractions(POSTS, 2, Date.parse("2026-03-12T00:00:00Z"));
  assert.equal(weeks.length, 2);
  assert.deepEqual(
    weeks.map(({ label, reels, carousels, static: s, posts }) => ({ label, reels, carousels, s, posts })),
    [
      { label: "Mar 2", reels: 110, carousels: 55, s: 0, posts: 2 },
      { label: "Mar 9", reels: 100, carousels: 0, s: 20, posts: 2 },
    ]
  );
});

test("hashtagLift compares tag posts with the account average and drops one-offs", () => {
  const tags = hashtagLift(POSTS, { minPosts: 2 });
  assert.deepEqual(tags.map((t) => t.tag), ["#b", "#a", "#c"]);
  assert.equal(tags[0].posts, 2);
  assert.equal(tags[0].avgInteractions, 105);
  assert.equal(+tags[0].lift.toFixed(3), +(105 / 71.25).toFixed(3));
  assert.deepEqual(hashtagLift(POSTS, { minPosts: 3 }), []);
  assert.deepEqual(hashtagLift([]), []);
});

test("bestPublishDay needs enough posts on a day", () => {
  // Mon: Mar 2 (110) + Mar 9 (20, 100); Tue has a single post.
  assert.deepEqual(bestPublishDay(POSTS, 2), { day: "Mon", posts: 3, avgInteractions: 230 / 3 });
  assert.equal(bestPublishDay(POSTS, 4), null);
});

test("summarizeFollowerSeries computes weekly/monthly growth and daily follower trajectory", () => {
  const days = Array.from({ length: 10 }, (_, i) => ({
    value: i < 3 ? 2 : 1, // first 3 days = +6, last 7 days = +7 -> total +13
    endTime: `2026-12-0${i + 1}T08:00:00+0000`,
  }));
  const res = summarizeFollowerSeries(1013, days);
  assert.equal(res.currentFollowers, 1013);
  assert.equal(res.monthlyGrowth, 13);
  assert.equal(res.weeklyGrowth, 7);
  assert.equal(res.monthlyStartFollowers, 1000);
  assert.equal(res.weeklyStartFollowers, 1006);
  assert.equal(res.series[0].followers, 1002);
  assert.equal(res.series[res.series.length - 1].followers, 1013);

  const empty = summarizeFollowerSeries(500, []);
  assert.equal(empty.weeklyGrowth, null);
  assert.equal(empty.monthlyGrowth, null);
  assert.deepEqual(empty.series, []);
});
