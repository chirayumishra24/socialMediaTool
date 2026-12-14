import test from "node:test";
import assert from "node:assert/strict";
import {
  isIsoDate,
  getWeekBoundsForDate,
  shiftWeekBounds,
  getPresetWeek,
  isValidDateRange,
  filterItemsByWeek,
  countDaysInclusive,
} from "../src/lib/week-filter.js";

test("isIsoDate validates real calendar dates strictly", () => {
  assert.equal(isIsoDate("2026-12-09"), true);
  assert.equal(isIsoDate("2026-02-29"), false);
  assert.equal(isIsoDate("2024-02-29"), true);
  assert.equal(isIsoDate("2026-13-01"), false);
  assert.equal(isIsoDate("not-a-date"), false);
});

test("getWeekBoundsForDate snaps any weekday to Monday-Sunday UTC bounds", () => {
  // 2026-12-09 is a Wednesday -> Mon Dec 7 to Sun Dec 13, 2026
  const wed = getWeekBoundsForDate("2026-12-09");
  assert.deepEqual(wed, {
    startDate: "2026-12-07",
    endDate: "2026-12-13",
    label: "Dec 7 – 13, 2026",
  });

  // Sunday stays in the ending week
  const sun = getWeekBoundsForDate("2026-12-13");
  assert.equal(sun.startDate, "2026-12-07");
  assert.equal(sun.endDate, "2026-12-13");

  // Monday starts its own week
  const mon = getWeekBoundsForDate("2026-12-14");
  assert.equal(mon.startDate, "2026-12-14");
  assert.equal(mon.endDate, "2026-12-20");

  // Cross-year label formatting
  const crossYear = getWeekBoundsForDate("2026-12-31");
  assert.deepEqual(crossYear, {
    startDate: "2026-12-28",
    endDate: "2027-01-03",
    label: "Dec 28, 2026 – Jan 3, 2027",
  });
});

test("shiftWeekBounds moves backward and forward cleanly", () => {
  const prev = shiftWeekBounds("2026-12-07", -1);
  assert.equal(prev.startDate, "2026-11-30");
  assert.equal(prev.endDate, "2026-12-06");
  assert.equal(prev.label, "Nov 30 – Dec 6, 2026");

  const next = shiftWeekBounds("2026-12-07", 1);
  assert.equal(next.startDate, "2026-12-14");
  assert.equal(next.endDate, "2026-12-20");
});

test("getPresetWeek returns this or last week relative to reference date", () => {
  const now = new Date("2026-12-10T10:00:00.000Z");
  assert.equal(getPresetWeek("this", now).startDate, "2026-12-07");
  assert.equal(getPresetWeek("last", now).startDate, "2026-11-30");
  assert.equal(getPresetWeek("last", now).endDate, "2026-12-06");
});

test("filterItemsByWeek filters posts/videos strictly inside [startDate, endDate]", () => {
  const items = [
    { id: "before", timestamp: "2026-12-06T23:59:59+0000" },
    { id: "start", timestamp: "2026-12-07T00:00:00+0000" },
    { id: "mid", publishedAt: "2026-12-10T12:00:00Z" },
    { id: "end", date: "2026-12-13" },
    { id: "after", timestamp: "2026-12-14T00:00:00+0000" },
    { id: "missing" },
  ];

  const filtered = filterItemsByWeek(items, "2026-12-07", "2026-12-13");
  assert.deepEqual(
    filtered.map((x) => x.id),
    ["start", "mid", "end"]
  );
  assert.equal(isValidDateRange("2026-12-07", "2026-12-13"), true);
  assert.equal(isValidDateRange("2026-12-14", "2026-12-13"), false);
  assert.equal(countDaysInclusive("2026-12-07", "2026-12-13"), 7);
});
