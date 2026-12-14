import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isDateKey,
  previousUtcDateKey,
  utcDayBounds,
  historyDocId,
  validateCaptureDate,
  buildHistorySeries,
  buildHistorySheet,
} from "../src/lib/meta/history-utils.js";

const NOW = new Date("2026-12-14T03:00:00Z");

test("isDateKey accepts real calendar days only", () => {
  assert.equal(isDateKey("2026-12-13"), true);
  assert.equal(isDateKey("2026-02-30"), false);
  assert.equal(isDateKey("2026-1-3"), false);
  assert.equal(isDateKey(null), false);
});

test("previousUtcDateKey and utcDayBounds describe one complete UTC day", () => {
  assert.equal(previousUtcDateKey(NOW), "2026-12-13");
  const { since, until } = utcDayBounds("2026-12-13");
  assert.equal(new Date(since * 1000).toISOString(), "2026-12-13T00:00:00.000Z");
  assert.equal(until - since, 86400);
});

test("history doc ids never collide with deep-insights snapshot ids", () => {
  assert.equal(historyDocId("ccis", "2026-12-13"), "daily_ccis_2026-12-13");
  assert.ok(!historyDocId("ccis", "2026-12-13").startsWith("snap_"));
});

test("validateCaptureDate allows yesterday back to 28 days, nothing else", () => {
  assert.equal(validateCaptureDate("2026-12-13", NOW), null);
  assert.equal(validateCaptureDate("2026-11-16", NOW), null);
  assert.match(validateCaptureDate("2026-12-14", NOW), /or earlier/);
  assert.match(validateCaptureDate("2026-11-15", NOW), /or later/);
  assert.match(validateCaptureDate("13-12-2026", NOW), /YYYY-MM-DD/);
});

test("buildHistorySeries sorts by date and never bridges a missing day", () => {
  const series = buildHistorySeries(
    [
      { date: "2026-12-12", followers: 2795 },
      { date: "2026-12-10", followers: 2789 },
      { date: "2026-12-11", followers: 2790 },
      { date: "2026-12-13", followers: null },
      { date: "bad", followers: 1 },
    ],
    ["followers"]
  );
  assert.deepEqual(series.map((r) => r.date), ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]);
  assert.deepEqual(series.map((r) => r.followersChange), [null, 1, 5, null]);

  const gap = buildHistorySeries(
    [
      { date: "2026-12-10", followers: 100 },
      { date: "2026-12-12", followers: 110 },
    ],
    ["followers"]
  );
  assert.equal(gap[1].followersChange, null, "a two-day jump is not a daily change");
});

test("buildHistorySheet writes 'Not available', never 0, for missing values", () => {
  const ig = buildHistorySheet("instagram", [
    { date: "2026-12-13", followers: 2789, followersChange: null, metrics: { views: 87818, reach: null } },
  ]);
  assert.equal(ig.rows[0][0], "Date (UTC)");
  assert.deepEqual(ig.rows[1].slice(0, 5), ["2026-12-13", 2789, "Not available", 87818, "Not available"]);

  const yt = buildHistorySheet("youtube", [{ date: "2026-12-13", subscribers: 0, totalViews: 500 }]);
  assert.equal(yt.rows[1][1], 0, "a measured zero stays zero");
  assert.equal(yt.rows[1][2], "Not available");
});
