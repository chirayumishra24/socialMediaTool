/**
 * Runs the real Apps Script file against a fake sheet, to prove the Target
 * Dashboard update writes only where it should.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SOURCE = fs.readFileSync(new URL("../docs/target-dashboard-apps-script.gs", import.meta.url), "utf8");
const HEADER = ["", "Brand", "Metric", "Weekly Target", "Monthly Target", "3-Month Target", "Year-End Target", "To be added by Chirayu"];

function runSync({ weeklyHeader, rows, times = 1 }) {
  const noteCol = 11; // Average Weekly once our two columns are in
  const grid = [
    [...HEADER, weeklyHeader, "Average\nMonthly"],
    ["", "CCIS - Instagram", "FOLLOWERS  Growth", "100", "500", "", "", "Unfollowers : add", "46", "277"],
    ["", "", "Impressions", "5k", "20k", "", "", "", "typed", ""],
    ["", "", "", "", "", "", "", "", "", ""],
    ["", "Some other brand", "Impressions", "1", "2", "", "", "", "keep", "keep"],
  ];
  const before = structuredClone(grid);
  const opened = [];
  const notes = {};
  const sheet = {
    getLastRow: () => grid.findLastIndex((r) => r.some((v) => v !== "")) + 1,
    getMaxRows: () => grid.length,
    insertRowsAfter: (_, n) => {
      for (let i = 0; i < n; i++) grid.push(grid[0].map(() => ""));
    },
    getLastColumn: () => Math.max(...grid.map((r) => r.length)),
    insertColumnBefore: (c) => grid.forEach((r) => r.splice(c - 1, 0, "")),
    setColumnWidth: () => {},
    getRange: (r, c, h = 1, w = 1) => {
      const each = (fn) => Array.from({ length: h }, (_, i) => Array.from({ length: w }, (_, j) => fn(r + i, c + j)));
      const range = {
        getDisplayValues: () => each((y, x) => String(grid[y - 1][x - 1] ?? "")),
        getNotes: () => each((y, x) => (x === noteCol && y === 3 ? "Written by a person" : "")),
        setValue: (v) => {
          grid[r - 1][c - 1] = v;
          return range;
        },
        setNote: (v) => {
          notes[`${r},${c}`] = v;
          return range;
        },
        copyTo: () => {},
        merge: () => range,
        setWrap: () => range,
        setHorizontalAlignment: () => range,
        setFontWeight: () => range,
      };
      return range;
    },
  };
  const context = vm.createContext({
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => "test-secret" }) },
    UrlFetchApp: {
      fetch: () => ({
        getResponseCode: () => 200,
        getContentText: () =>
          JSON.stringify({
            ok: true,
            week: { startDate: "2026-12-07", endDate: "2026-12-13", label: "Dec 7 – 13, 2026" },
            month: { startDate: "2026-11-16", endDate: "2026-12-13" },
            rows,
          }),
      }),
    },
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (name) => {
          opened.push(name);
          return sheet;
        },
      }),
    },
  });
  vm.runInContext(SOURCE, context);
  let result;
  for (let i = 0; i < times; i++) result = vm.runInContext("syncTargetDashboard()", context);
  return { grid, before, opened, notes, result };
}

const ROWS = [
  { brand: "CCIS - Instagram", metric: "FOLLOWERS Growth", weekly: "52 (+1.9%)", monthly: "280 (+11%)", unfollowers: "Weekly: 14\nMonthly: 40", boosts: "=HYPERLINK(1)", note: "12 from boosted posts left out" },
  { brand: "CCIS - Instagram", metric: "Impressions", weekly: null, monthly: 20000, unfollowers: "", boosts: "", note: "n" },
];
const OLD_WEEK = "Average \nWeekly\n [Nov 30 - Dec 6]";

test("adds two columns before the averages and fills only matched rows", () => {
  const { grid, before, opened, notes, result } = runSync({ weeklyHeader: OLD_WEEK, rows: ROWS });
  assert.deepEqual(opened, ["Target Dashboard"]);
  assert.equal(result.updated, 2);
  assert.deepEqual(grid[0], [
    ...HEADER,
    "Unfollowers",
    "Boosted post (which and when)",
    "Average \nWeekly\n [Dec 7 - 13]",
    "Average\nMonthly\n [Nov 16 - Dec 13]",
  ]);
  // Caption text can't become a formula.
  assert.deepEqual(grid[1].slice(8), ["Weekly: 14\nMonthly: 40", "'=HYPERLINK(1)", "52 (+1.9%)", "280 (+11%)"]);
  // A new week never keeps last week's number.
  assert.deepEqual(grid[2].slice(8), ["", "", "Not available", 20000]);
  // Caveats become a hover note, but never over a person's own note.
  assert.deepEqual(notes, { "2,11": "SkilliZee Sync: 12 from boosted posts left out" });
  // Columns A-H, blank rows and unknown brands keep their content.
  grid.forEach((row, i) => assert.deepEqual(row.slice(0, 8), before[i].slice(0, 8)));
  grid.slice(3).forEach((row, i) => assert.deepEqual(row.slice(8), ["", "", ...before[i + 3].slice(8)]));
});

test("adds CCWS once, below the last row, and leaves its targets blank", () => {
  const ccws = ["Instagram", "YouTube"].flatMap((p) =>
    ["Views", "Likes"].map((metric) => ({ brand: `CCWS - ${p}`, branchToAdd: "CCWS", metric, weekly: 7, monthly: 9, unfollowers: "", boosts: "", note: "" }))
  );
  const { grid, before, result } = runSync({ weeklyHeader: OLD_WEEK, rows: [...ROWS, ...ccws], times: 2 });
  assert.equal(result.updated, 6);
  assert.deepEqual(grid.slice(before.length).map((r) => r.map(String).join("|")), [
    "|||||||||||",
    "|CCWS - Instagram|Views||||||||7|9",
    "||Likes||||||||7|9",
    "|||||||||||",
    "|CCWS - YouTube|Views||||||||7|9",
    "||Likes||||||||7|9",
  ]);
});

test("running again doesn't add the columns twice", () => {
  const { grid } = runSync({ weeklyHeader: OLD_WEEK, rows: ROWS, times: 3 });
  assert.equal(grid[0].length, 12);
  assert.equal(grid[0].filter((h) => h === "Unfollowers").length, 1);
});

test("keeps a number typed in for the same week when the tool has none", () => {
  const { grid } = runSync({ weeklyHeader: "Average \nWeekly\n [Dec 7 - 13]", rows: ROWS });
  assert.equal(grid[2][10], "typed");
  assert.equal(grid[1][10], "52 (+1.9%)");
});

test("the menu only offers functions that exist, and automatic updates keep one trigger", () => {
  const menu = [];
  const ui = { createMenu: () => ui, addItem: (_, fn) => (menu.push(fn), ui), addToUi: () => {}, alert: () => {} };
  const trigger = (name) => ({ getHandlerFunction: () => name });
  let triggers = [trigger("syncTargetDashboardScheduled"), trigger("someoneElses")];
  const context = vm.createContext({
    SpreadsheetApp: { getUi: () => ui },
    ScriptApp: {
      getProjectTriggers: () => [...triggers],
      deleteTrigger: (t) => (triggers = triggers.filter((x) => x !== t)),
      newTrigger: (name) => ({ timeBased: () => ({ everyHours: () => ({ create: () => triggers.push(trigger(name)) }) }) }),
    },
  });
  vm.runInContext(SOURCE, context);
  vm.runInContext("onOpen(); installTargetTrigger(); installTargetTrigger();", context);
  for (const fn of menu) assert.equal(vm.runInContext("typeof " + fn, context), "function");
  const names = triggers.map((t) => t.getHandlerFunction());
  assert.deepEqual(names, ["someoneElses", "syncTargetDashboardScheduled"]);
  assert.equal(vm.runInContext("typeof " + names[1], context), "function");
});
