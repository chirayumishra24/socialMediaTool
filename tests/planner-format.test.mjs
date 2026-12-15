import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PLANNER_HEADER,
  buildPlannerMonth,
  buildPlannerSheet,
  instagramMonthlyItems,
  plannerDay,
  youtubeMonthlyItems,
} from "../src/lib/monthly-breakdown.js";

test("plannerDay uses India time, so a late-evening UTC post lands on the next day", () => {
  assert.equal(plannerDay("2026-10-02T20:00:00Z"), "2026-10-03");
  assert.equal(plannerDay("2026-10-02T10:00:00Z"), "2026-10-02");
  assert.equal(plannerDay("not a date"), null);
});

test("planner month lists every day with weeks starting on the 1st and then each Tuesday", () => {
  const rows = buildPlannerMonth("2026-10", []);
  assert.equal(rows.length, 31);
  assert.deepEqual(rows[0].slice(0, 3), ["Week 1", "1/10/26", "Thursday"]);
  assert.deepEqual(rows[4].slice(0, 3), ["", "5/10/26", "Monday"]);
  assert.deepEqual(rows[5].slice(0, 3), ["Week 2", "6/10/26", "Tuesday"]);
  assert.equal(rows[12][0], "Week 3");
  assert.equal(rows[19][0], "Week 4");
  assert.equal(rows[26][0], "Week 5");
  assert.ok(rows.every((r) => r.length === PLANNER_HEADER.length));
});

test("Instagram posts fill Post Type, Content, Link, Thumbnail and the counts on their day", () => {
  const items = instagramMonthlyItems([
    { id: "a", timestamp: "2026-10-03T06:00:00+0000", contentType: "Reel / Video", caption: "Parent Testimony\nmore", likes: 40, comments: 3, views: 1200, url: "https://ig/a", thumbnail: "https://img/a" },
    { id: "b", timestamp: "2026-10-03T09:00:00+0000", contentType: "Carousel", caption: "Second post", likes: 10, comments: 0, views: null, url: "https://ig/b", thumbnail: "" },
  ]);
  const rows = buildPlannerMonth("2026-10", items);
  const day3 = rows.filter((r) => r[1] === "3/10/26");
  assert.equal(day3.length, 2);
  assert.deepEqual(day3[0].slice(3, 7), ["Reel", "Parent Testimony", "https://ig/a", "https://img/a"]);
  assert.deepEqual(day3[0].slice(11), [1200, 40, 3]);
  assert.equal(day3[1][3], "Carousel");
  assert.equal(day3[1][11], "Not available", "unmeasured views are never 0");
  assert.equal(day3[1][14 - 1], 0, "a real zero stays 0");
  assert.equal(rows.length, 32, "the second post adds a row; empty days stay");
});

test("planner sheet: newest month first, title and header per month, partial oldest month flagged", () => {
  const videos = youtubeMonthlyItems([
    { id: "v1", publishedAt: "2026-11-05T10:00:00Z", title: "Annual day", isShort: false, views: 900, likes: 30, comments: 2, url: "https://yt/1", thumbnail: "https://yt/t1" },
    { id: "v2", publishedAt: "2026-10-20T10:00:00Z", title: "Ideathon", isShort: true, views: 300, likes: 9, comments: 1, url: "https://yt/2" },
  ]);
  const [sheet] = buildPlannerSheet(videos, { cap: 2 });
  assert.equal(sheet.name, "Planner format");
  assert.match(sheet.rows[0][0], /^November 2026/);
  assert.deepEqual(sheet.rows[1], PLANNER_HEADER);
  const octTitle = sheet.rows.find((r) => /^October 2026/.test(r[0] || ""));
  assert.match(octTitle[0], /partial month/);
  assert.doesNotMatch(sheet.rows[0][0], /partial/);
  const short = sheet.rows.find((r) => r[4] === "Ideathon");
  assert.equal(short[3], "Short");
  assert.deepEqual(buildPlannerSheet([]), []);
});
