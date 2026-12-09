import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseTargetValue,
  parseTargetDashboardCsv,
  evaluateTargetProgress,
} from "../src/lib/targets-sheet.js";

test("parseTargetValue handles integers, k-shorthand, ranges, and text goals", () => {
  assert.deepEqual(parseTargetValue("100"), { min: 100, max: 100, display: "100" });
  assert.deepEqual(parseTargetValue("20k"), { min: 20000, max: 20000, display: "20k" });
  assert.deepEqual(parseTargetValue("8000-10000"), { min: 8000, max: 10000, display: "8000-10000" });
  assert.deepEqual(parseTargetValue("40-50"), { min: 40, max: 50, display: "40-50" });
  assert.deepEqual(parseTargetValue("3000+ increase"), { min: 3000, max: 3000, display: "3000+ increase" });
  assert.deepEqual(parseTargetValue("Consistent growth"), { min: null, max: null, display: "Consistent growth" });
});

test("parseTargetDashboardCsv parses CCIS, SkilliZee, and Lata Ma'am IG + YT rows", () => {
  const sampleCsv = [
    '"","Brand","Metric","Weekly Target","Monthly Target","3-Month Target","Year-End Target","","Average Weekly","Average Monthly"',
    '"","CCIS - Instagram","FOLLOWERS Growth","100","500","3000+ increase","6K - 8K total","","29","177"',
    '"","","Impressions","","20k","50K+","10K - 15K avg","","",""',
    '"","SkilliZee- YouTube","Subscribers","10","40-50","","","","2","10"',
    '"","Lata ma\'am - Youtube","Views","2500","10000-12000","","","","",""',
  ].join("\n");

  const rows = parseTargetDashboardCsv(sampleCsv);
  assert.equal(rows.length, 4);

  assert.equal(rows[0].brandKey, "ccis");
  assert.equal(rows[0].platform, "instagram");
  assert.equal(rows[0].metricKey, "followers_growth");
  assert.equal(rows[0].weekly.min, 100);
  assert.equal(rows[0].monthly.min, 500);
  assert.equal(rows[0].sheetReportedWeekly, 29);

  assert.equal(rows[1].brandKey, "ccis");
  assert.equal(rows[1].platform, "instagram");
  assert.equal(rows[1].metricKey, "impressions");
  assert.equal(rows[1].monthly.min, 20000);

  assert.equal(rows[2].brandKey, "skillizee");
  assert.equal(rows[2].platform, "youtube");
  assert.equal(rows[2].metricKey, "subscribers");
  assert.equal(rows[2].monthly.min, 40);
  assert.equal(rows[2].monthly.max, 50);

  assert.equal(rows[3].brandKey, "lata-maam");
  assert.equal(rows[3].platform, "youtube");
  assert.equal(rows[3].metricKey, "views");
  assert.equal(rows[3].weekly.min, 2500);
});

test("evaluateTargetProgress classifies achieved, on-track, behind, and missing data", () => {
  const target = parseTargetValue("100");
  assert.equal(evaluateTargetProgress(120, target).status, "achieved");
  assert.equal(evaluateTargetProgress(80, target).status, "on-track");
  assert.equal(evaluateTargetProgress(40, target).status, "behind");
  assert.equal(evaluateTargetProgress(null, target).status, "no-data");
});
