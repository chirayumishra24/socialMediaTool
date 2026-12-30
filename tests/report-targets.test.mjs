import { test } from "node:test";
import assert from "node:assert/strict";
import { TARGET_EDITORS, canSetTargets } from "../src/lib/report-access.js";
import { editablePeriods, usualTargets, validateSetTargets } from "../src/lib/report-targets.js";
import { podcastTargetRows } from "../src/lib/podcast-report.js";
import { reportRows } from "../src/lib/target-report.js";
import { TARGET_PATTERN } from "../src/lib/target-report-view.js";
import { parseTargetDashboardCsv } from "../src/lib/targets-sheet.js";

const SHEET = parseTargetDashboardCsv(
  ",Brand,Metric,Weekly Target,Monthly Target\n,CCIS - Instagram,Impressions,5k,20k\n,,Engagement,800,3000\n,CCIS - YouTube,Views,1500,6000\n,SkilliZee - Instagram,Engagement,700,2500"
);
const ACCOUNTS = [{ id: "playbox", name: "Playbox", youtube: false, ccisInstagramTargets: true }];
const targetOf = (rows, id, period = "weekly") => rows.find((r) => r.id === id)[period].display;

test("only the four named Super Admins can set targets", () => {
  assert.deepEqual(TARGET_EDITORS, ["pa2@skillizee.io", "tech@skillizee.io", "aarna@cambridgecourtgroup.com", "shaliniccws@gmail.com"]);
  assert.equal(canSetTargets({ email: "Aarna@cambridgecourtgroup.com" }), true);
  assert.equal(canSetTargets({ email: "pa1@skillizee.io", isAdmin: true, roles: ["superadmin"] }), false);
  assert.equal(canSetTargets({ email: "lead@example.test", isAdmin: true, roles: ["superadmin", "sme"], reportBranches: ["ccis"] }), false);
  assert.equal(canSetTargets(null), false);
});

test("editablePeriods covers the last, this and the next week and month, over a year's end", () => {
  const periods = editablePeriods(new Date("2026-12-30T06:00:00Z"));
  assert.deepEqual(periods.map((p) => [p.name, p.id, p.shownFrom]), [
    ["Last week", "weekly_2026-12-21", null], ["This week", "weekly_2026-12-28", null], ["Next week", "weekly_2027-01-04", "2027-01-04"],
    ["Last month", "monthly_2026-11-01", null], ["This month", "monthly_2026-12-01", "2027-01-01"], ["Next month", "monthly_2027-01-01", "2027-02-01"],
  ]);
  assert.equal(periods[5].label, "Jan 1 – 31, 2027");
  // The 31st must not skip a short month.
  assert.equal(editablePeriods(new Date("2027-01-31T06:00:00Z"))[5].id, "monthly_2027-02-01");
});

test("a set target replaces the usual one for its period, and CCIS followers follow it", () => {
  const set = { weekly: { ccis__instagram__engagement: "900", playbox__instagram__engagement: "1k" } };
  const rows = reportRows(SHEET, ACCOUNTS, set);
  assert.deepEqual(
    ["ccis", "ccws", "playbox", "skillizee"].map((b) => targetOf(rows, `${b}__instagram__engagement`)),
    ["900", "900", "1k", "700"]
  );
  assert.equal(rows.find((r) => r.id === "playbox__instagram__engagement").weekly.min, 1000);
  assert.equal(targetOf(rows, "ccis__instagram__engagement", "monthly"), "3000");
  // Rows the sheet lacks can have one too.
  assert.equal(targetOf(reportRows(SHEET, [], { monthly: { ccis__instagram__posts: "16" } }), "ccws__instagram__posts", "monthly"), "16");
  assert.deepEqual(reportRows(SHEET, ACCOUNTS, { weekly: {}, monthly: {} }), reportRows(SHEET, ACCOUNTS));
});

test("usualTargets is what a row gets without its own set target", () => {
  const usual = usualTargets([SHEET, ACCOUNTS], "weekly", { ccis__instagram__engagement: "900", playbox__instagram__engagement: "1k" });
  assert.deepEqual(
    ["ccis", "ccws", "playbox"].map((b) => usual[`${b}__instagram__engagement`]),
    ["800", "900", "900"]
  );
});

test("validateSetTargets takes numbers, k and ranges, and an empty text to undo", () => {
  const editor = { rows: reportRows(SHEET, ACCOUNTS), periods: editablePeriods(new Date("2026-12-30T06:00:00Z")) };
  const check = (targets, id = "weekly_2027-01-04") => validateSetTargets({ id, targets }, editor);
  const one = (text) => check({ ccis__instagram__engagement: text });
  for (const ok of ["800", "5,000", "5k", "1.5K", "8000-10000", "8k–10k", "", " 900 "]) {
    assert.deepEqual(one(ok).value, { id: "weekly_2027-01-04", targets: { ccis__instagram__engagement: ok.trim() } }, ok);
  }
  for (const bad of ["0", "-5", "abc", "800 likes", "10-5", "5k+", "<b>1</b>", "9".repeat(31)]) {
    assert.match(one(bad).error, /^CCIS Instagram, Engagement: write a number/, bad);
  }
  assert.ok(check({ nope: "5" }).error);
  const withPodcasts = { ...editor, rows: [...editor.rows, ...podcastTargetRows([])] };
  const podcast = (text) => validateSetTargets({ id: "monthly_2027-01-01", targets: { podcast__cchs__views: text } }, withPodcasts);
  assert.deepEqual(podcast("2k").value, { id: "monthly_2027-01-01", targets: { podcast__cchs__views: "2k" } });
  assert.match(podcast("many").error, /^CCHS Podcasts, Views: write a number/);
  assert.ok(check({ ccis__instagram__engagement: 5 }).error);
  assert.ok(check({}).error);
  assert.ok(check({ ccis__instagram__engagement: "5" }, "weekly_2027-02-01").error, "too far ahead");
  assert.ok(validateSetTargets(null, editor).error);
  // Browsers compile an input's pattern with the v flag.
  assert.equal(new RegExp(`^(?:${TARGET_PATTERN})$`, "v").test("8000-10000"), true);
});
