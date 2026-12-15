import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildMonthlyBreakdown,
  buildMonthlySheets,
  instagramMonthlyItems,
  youtubeMonthlyItems,
  monthLabel,
} from "../src/lib/monthly-breakdown.js";
import { buildInstagramSheets } from "../src/lib/export/analytics-workbook.js";

const items = [
  { id: "a", date: "2026-12-10T10:00:00Z", views: 1000, likes: 50, comments: 5 },
  { id: "b", date: "2026-12-02T10:00:00Z", views: null, likes: 30, comments: 3 },
  { id: "c", date: "2026-11-20T10:00:00Z", views: 400, likes: 20, comments: 0 },
  { id: "d", date: "2026-11-03T10:00:00Z", views: 600, likes: 10, comments: 2 },
];

test("months are newest first with per-month averages over measured values only", () => {
  const months = buildMonthlyBreakdown(items);
  assert.deepEqual(months.map((m) => m.month), ["2026-12", "2026-11"]);
  const dec = months[0];
  assert.equal(dec.label, "December 2026");
  assert.equal(dec.count, 2);
  assert.equal(dec.views.avg, 1000, "a post without a view count is left out, not counted as 0");
  assert.equal(dec.views.measured, 1);
  assert.equal(dec.likes.avg, 40);
  assert.equal(months[1].comments.avg, 1);
  assert.deepEqual(dec.items.map((i) => i.id), ["a", "b"]);
});

test("the oldest month is flagged partial only when the source list may be truncated", () => {
  assert.equal(buildMonthlyBreakdown(items).some((m) => m.partial), false);
  const capped = buildMonthlyBreakdown(items, { cap: 4 });
  assert.deepEqual(capped.map((m) => m.partial), [false, true]);
  assert.deepEqual(buildMonthlyBreakdown([]), []);
});

test("monthly sheets list every post with a per-month average row and notes", () => {
  const [avg, posts] = buildMonthlySheets(buildMonthlyBreakdown(items, { cap: 4 }));
  assert.equal(avg.name, "Monthly averages");
  assert.deepEqual(avg.rows[1].slice(0, 5), ["December 2026", 2, 1000, 40, 4]);
  assert.match(avg.rows[1][8], /Views measured for 1 of 2/);
  assert.match(avg.rows[2][8], /Partial month/);
  assert.equal(posts.rows[2][4], "Not available", "missing views are labelled, never 0");
  assert.equal(posts.rows[3][0], "December 2026 — average");
  assert.deepEqual(buildMonthlySheets([]), []);
});

test("platform normalizers keep views, likes and comments as measured", () => {
  const ig = instagramMonthlyItems([{ id: "1", timestamp: "2026-12-01T00:00:00Z", caption: "Line one\nline two", likes: 3, comments: 1, views: 90, contentType: "Carousel", url: "u" }]);
  assert.deepEqual(ig[0], { id: "1", date: "2026-12-01T00:00:00Z", title: "Line one", format: "Carousel", postType: "Carousel", thumbnail: "", views: 90, likes: 3, comments: 1, url: "u" });
  const yt = youtubeMonthlyItems([{ id: "v", publishedAt: "2026-12-01T00:00:00Z", title: "T", isShort: true, views: 5, likes: 1, comments: 0, url: "y" }]);
  assert.equal(yt[0].format, "Short");
  assert.equal(yt[0].comments, 0);
  assert.equal(monthLabel("2026-01"), "January 2026");
});

test("Instagram export builds monthly sheets from all loaded posts, not just the selected week", () => {
  const all = [
    { id: "1", timestamp: "2026-12-10T00:00:00Z", likes: 5, comments: 1, views: 100 },
    { id: "2", timestamp: "2026-11-10T00:00:00Z", likes: 7, comments: 2, views: 200 },
  ];
  const sheets = buildInstagramSheets({ accountName: "CCWS", handle: "ccws", overview: null, posts: [all[0]], allPosts: all, followers: null, exportedAt: "2026-12-15T00:00:00Z" });
  const avg = sheets.find((s) => s.name === "Monthly averages");
  assert.equal(avg.rows.length, 3, "header + December + November");
});
