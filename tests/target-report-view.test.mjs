import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { formatTarget, layoutBlock, metTargets, parseSavedFilters } from "../src/lib/target-report-view.js";

const cell = (value, status = "qualitative") => ({ value, progress: { status } });
const row = (metricKey, weekly, monthly, extra = {}) => ({ id: metricKey, metricKey, weekly, monthly, ...extra });

test("targets are written one way, whatever was typed in the sheet", () => {
  const cases = {
    "5k": "5,000",
    "1500": "1,500",
    "4.5K total followers": "4,500 total followers",
    "50K+": "50,000+",
    "100k": "1,00,000",
    "1.5M": "15,00,000",
    "40-50": "40–50",
    "8000-10000": "8,000–10,000",
    "3000+ increase": "3,000+ increase",
    "6K – 8K total followers": "6,000–8,000 total followers",
    "10,000": "10,000",
    "1.5% growth": "1.5% growth",
    "5 more posts": "5 more posts",
    "Consistent growth by 2027": "Consistent growth by 2027",
    "": "",
  };
  for (const [typed, shown] of Object.entries(cases)) assert.equal(formatTarget(typed), shown, typed);
  assert.equal(formatTarget(undefined), "");
});

test("met counts only targets that could be checked", () => {
  const rows = [row("a", cell(5, "achieved")), row("b", cell(1, "behind")), row("c", cell(null, "no-data")), row("d", cell(3))];
  assert.deepEqual(metTargets(rows, "weekly"), { met: 1, of: 2 });
  assert.equal(metTargets(rows.slice(2), "weekly"), null);
});

test("post counts become one line; a missing count is never shown as none", () => {
  const block = (r, c) => layoutBlock([
    row("impressions", cell(9), cell(9)),
    row("reels", cell(r[0]), cell(r[1])),
    row("carousels", cell(c[0]), cell(c[1])),
  ]).content;
  assert.deepEqual(block([2, 1200], [1, 0]), { weekly: "2 reels, 1 carousel", monthly: "1,200 reels, 0 carousels" });
  assert.deepEqual(block([0, null], [0, 3]), { weekly: "None", monthly: "Not available" });
});

test("a block without numbers keeps its targets, not its added rows", () => {
  const none = cell(null, "no-data");
  const rows = [row("engagement", none, none), row("likes", none, none, { part: true }), row("reels", none, none)];
  const view = layoutBlock(rows);
  assert.deepEqual([view.noNumbers, view.rows.map((r) => r.id), view.content], [true, ["engagement"], null]);
  // One period missing: every row stays, as the other period has numbers.
  const half = layoutBlock([row("engagement", cell(4), none), rows[1]]);
  assert.deepEqual([half.noNumbers, half.missing, half.rows.length], [false, { weekly: false, monthly: true }, 2]);
});

test("only below target keeps rows below in either period and the full met count", () => {
  const rows = [
    row("views", cell(5, "achieved"), cell(1, "behind")),
    row("likes", cell(5, "achieved"), cell(4, "on-track")),
    row("reels", cell(1), cell(1)),
  ];
  const view = layoutBlock(rows, { belowOnly: true });
  assert.deepEqual([view.rows.map((r) => r.id), view.content, view.met.weekly], [["views"], null, { met: 2, of: 2 }]);
});

test("saved filters that can't be read count as none", () => {
  const none = { hidden: [], belowOnly: false };
  for (const bad of [null, "", "{", "null", '{"hidden":"ccis","belowOnly":"yes"}']) assert.deepEqual(parseSavedFilters(bad), none);
  assert.deepEqual(parseSavedFilters('{"hidden":["ccis",7],"belowOnly":true}'), { hidden: ["ccis"], belowOnly: true });
});

test("the page's code never imports the files that hold the sheet's id", () => {
  for (const file of ["../src/lib/target-report-view.js", "../src/components/TargetReport.jsx"]) {
    const imports = readFileSync(new URL(file, import.meta.url), "utf8").match(/from "[^"]+"/g) || [];
    assert.deepEqual(imports.filter((i) => /target-report(\.js)?"|targets-sheet/.test(i)), [], file);
  }
});
