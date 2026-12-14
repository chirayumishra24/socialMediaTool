import { test } from "node:test";
import assert from "node:assert/strict";
import {
  tokenAlerts,
  historyAlerts,
  detectPostOutliers,
  postAlerts,
  buildWeeklySummary,
  buildDigestSheets,
} from "../src/lib/meta/digest-rules.js";

const NOW = new Date("2026-12-14T03:00:00Z");
const ACCOUNT = { id: "ccis", name: "CCIS" };

function day(date, extra = {}) {
  return { date, metrics: { views: 100, reach: 50, profile_views: 5, total_interactions: 10 }, metricErrors: {}, ...extra };
}

test("tokenAlerts flags expired, expiring and not-connected tokens only", () => {
  assert.equal(tokenAlerts(ACCOUNT, { connected: false })[0].kind, "not_connected");
  assert.equal(tokenAlerts(ACCOUNT, { connected: true, tokenHealth: "expired" })[0].severity, "high");
  const soon = tokenAlerts(ACCOUNT, { connected: true, tokenHealth: "expiring_soon", daysUntilExpiry: 1 });
  assert.match(soon[0].message, /expires in 1 day\./);
  assert.equal(tokenAlerts(ACCOUNT, { connected: true, tokenHealth: "healthy", daysUntilExpiry: 50 }).length, 0);
  assert.deepEqual(tokenAlerts(ACCOUNT, null), []);
});

test("historyAlerts reports a missing snapshot and refused metrics for yesterday", () => {
  const missing = historyAlerts(ACCOUNT, [day("2026-12-12")], NOW);
  assert.equal(missing[0].kind, "sync_failed");
  assert.match(missing[0].message, /2026-12-13/);

  const refused = historyAlerts(
    ACCOUNT,
    [day("2026-12-13", { metricErrors: { views: { message: "Application does not have permission", fix: "Relink the Page" } } })],
    NOW
  );
  assert.equal(refused[0].kind, "metrics_refused");
  assert.equal(refused[0].fix, "Relink the Page");
});

test("historyAlerts flags a 7-day follower drop above max(10, 1%)", () => {
  const series = (end) => [day("2026-12-06", { followers: 2800 }), day("2026-12-13", { followers: end })];
  assert.equal(historyAlerts(ACCOUNT, series(2760), NOW).some((a) => a.kind === "follower_drop"), true);
  assert.equal(historyAlerts(ACCOUNT, series(2789), NOW).some((a) => a.kind === "follower_drop"), false, "11 of 2800 is under 1%");
  assert.equal(historyAlerts(ACCOUNT, [day("2026-12-13", { followers: 1 })], NOW).some((a) => a.kind === "follower_drop"), false, "no week-old point, no verdict");
});

test("detectPostOutliers compares last week's posts with the earlier median", () => {
  const old = Array.from({ length: 8 }, (_, i) => ({ id: `o${i}`, likes: 40, comments: 10, timestamp: `2026-11-${10 + i}T10:00:00Z` }));
  const result = detectPostOutliers(
    [...old, { id: "hit", likes: 150, comments: 20, timestamp: "2026-12-12T10:00:00Z" }, { id: "flop", likes: 10, comments: 0, timestamp: "2026-12-11T10:00:00Z" }, { id: "ok", likes: 45, comments: 5, timestamp: "2026-12-10T10:00:00Z" }],
    NOW
  );
  assert.equal(result.baselineMedian, 50);
  assert.deepEqual(result.outliers.map((o) => [o.id, o.direction]), [["hit", "over"], ["flop", "under"]]);
  assert.equal(postAlerts(ACCOUNT, result)[0].kind, "post_outperforming");

  assert.deepEqual(detectPostOutliers(old.slice(0, 3), NOW).outliers, [], "too few earlier posts gives no verdict");
});

test("buildWeeklySummary sums only stored days and says how many it covers", () => {
  const summary = buildWeeklySummary({
    account: ACCOUNT,
    igSeries: [day("2026-12-06", { followers: 2780 }), day("2026-12-12"), day("2026-12-13", { followers: 2789, metrics: { views: 300, reach: null } })],
    ytSeries: [{ date: "2026-12-06", subscribers: 100, totalViews: 5000 }, { date: "2026-12-13", subscribers: 104, totalViews: 5600 }],
    posts: [{ likes: 20, comments: 2, timestamp: "2026-12-12T10:00:00Z", permalink: "p1" }],
    now: NOW,
  });
  assert.equal(summary.daysCovered, 2, "the window is 7–13 Dec; 6 Dec is outside it");
  assert.equal(summary.followers, 2789);
  assert.equal(summary.followersChange7, 9);
  assert.equal(summary.views7, 400);
  assert.equal(summary.reach7, 50, "a day with no reach is skipped, not counted as 0");
  assert.equal(summary.postsPublished7, 1);
  assert.equal(summary.ytSubscribersChange7, 4);
  assert.equal(summary.ytViewsGain7, 600);

  const empty = buildWeeklySummary({ account: ACCOUNT, now: NOW });
  assert.equal(empty.views7, null);
  assert.equal(empty.followersChange7, null);
});

test("buildDigestSheets writes 'Not available' for unmeasured values and lists alerts", () => {
  const sheets = buildDigestSheets(
    [buildWeeklySummary({ account: ACCOUNT, now: NOW })],
    [{ accountName: "CCIS", severity: "high", message: "Token expired", fix: "Reconnect" }]
  );
  assert.equal(sheets[0].rows[1][2], "Not available");
  assert.deepEqual(sheets[1].rows[1], ["CCIS", "high", "Token expired", "Reconnect"]);
});
