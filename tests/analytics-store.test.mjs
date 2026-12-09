import { test } from "node:test";
import assert from "node:assert/strict";
import { computeTrends, buildSnapshotFromInsights } from "../src/lib/meta/analytics-store.js";

test("snapshot stores net new followers (sum of the daily series), not the last day", () => {
  const insights = {
    follower_count: { timeSeries: [{ value: 3 }, { value: 5 }, { value: 2 }] },
    views: { value: 4200 },
    reach: { value: 900 },
  };
  const snap = buildSnapshotFromInsights(insights, [], null);
  assert.equal(snap.account.newFollowers, 10);
  assert.equal(snap.account.views_28d, 4200);
  assert.equal("followers" in snap.account, false);
  assert.equal("impressions_28d" in snap.account, false);
});

test("snapshot marks unfetched metrics as null, not 0", () => {
  const snap = buildSnapshotFromInsights({}, [], null);
  assert.equal(snap.account.newFollowers, null);
  assert.equal(snap.account.views_28d, null);
});

test("computeTrends skips metrics missing from an older snapshot", () => {
  const current = { id: "b", account: { newFollowers: 12, views_28d: 500, reach_28d: 300 } };
  const legacy = { id: "a", account: { followers: 4, impressions_28d: 0, reach_28d: 200 } };
  const out = computeTrends([current, legacy]);
  assert.equal(out.available, true);
  assert.deepEqual(out.trends.newFollowers, { available: false });
  assert.deepEqual(out.trends.views, { available: false });
  assert.equal(out.direction.views, "unknown");
  assert.equal(out.trends.reach.change, 100);
  assert.doesNotMatch(out.summary, /follower/i);
});

test("computeTrends reports net-new-follower change when both snapshots have it", () => {
  const out = computeTrends([
    { id: "b", account: { newFollowers: 12 } },
    { id: "a", account: { newFollowers: 7 } },
  ]);
  assert.equal(out.direction.newFollowers, "up");
  assert.match(out.summary, /Net new followers 12 \(previous snapshot 7\)/);
});
