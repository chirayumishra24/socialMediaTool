import { test } from "node:test";
import assert from "node:assert/strict";
import { isShareExpired, isShareToken, isShareableWeek, toSharedReport, validateShareInput } from "../src/lib/report-share-core.js";
import { isPublicApiRequest } from "../src/lib/auth/core.js";
import { canSeeBranch } from "../src/lib/report-access.js";

const NOW = new Date("2026-12-15T06:00:00Z");
const KNOWN = ["ccis", "skillizee", "lata-maam"];
const TOKEN = "abcdefghijklmnopqrstuvwxyzABCD_-";

test("validateShareInput accepts known branches and platforms only", () => {
  const ok = validateShareInput(
    { name: "  CCIS   principal ", brandKeys: ["ccis", "skillizee", "ccis"], platforms: ["youtube", "instagram"], expiresInDays: 7 },
    KNOWN,
    NOW
  );
  assert.deepEqual(ok.value, {
    name: "CCIS principal",
    brandKeys: ["ccis", "skillizee"],
    platforms: ["instagram", "youtube"],
    expiresAt: "2026-12-22T06:00:00.000Z",
  });
  const base = { brandKeys: ["ccis"], platforms: ["instagram"] };
  assert.equal(validateShareInput(base, KNOWN, NOW).value.expiresAt, null);
  for (const bad of [{ brandKeys: [] }, { brandKeys: ["nope"] }, { platforms: [] }, { platforms: ["facebook"] }, { expiresInDays: 9999 }, { expiresInDays: "7" }]) {
    assert.ok(validateShareInput({ ...base, ...bad }, KNOWN, NOW).error, JSON.stringify(bad));
  }
  assert.ok(validateShareInput(null, KNOWN, NOW).error);
});

test("links expire at their date, and never when there is none", () => {
  assert.equal(isShareExpired({ expiresAt: "2026-12-15T05:59:59.000Z" }, NOW), true);
  assert.equal(isShareExpired({ expiresAt: "2026-12-15T06:00:01.000Z" }, NOW), false);
  assert.equal(isShareExpired({ expiresAt: null }, NOW), false);
});

test("visitors can open the last four complete weeks only", () => {
  assert.equal(isShareableWeek("2026-12-07", NOW), true);
  assert.equal(isShareableWeek("2026-11-16", NOW), true);
  assert.equal(isShareableWeek("2026-11-09", NOW), false);
  assert.equal(isShareableWeek("2026-12-14", NOW), false);
});

test("only a GET for one shared link skips the session check", () => {
  const open = (pathname, method = "GET") => isPublicApiRequest({ pathname, method, searchParams: new URLSearchParams() });
  assert.ok(isShareToken(TOKEN));
  assert.equal(open(`/api/shared-report/${TOKEN}`), true);
  assert.equal(open(`/api/shared-report/${TOKEN}`, "POST"), false);
  assert.equal(open(`/api/shared-report/${TOKEN}/more`), false);
  assert.equal(isShareToken("short"), false); // the route answers these itself
  assert.equal(open("/api/shared-report"), false);
  assert.equal(open("/api/admin/report-shares"), false);
  assert.equal(open("/api/targets/report"), false);
});

test("canSeeBranch hides a branch from a named login, even a Super Admin", () => {
  const admin = (sub) => ({ sub, isAdmin: true, roles: ["superadmin"] });
  assert.equal(canSeeBranch(admin("Aarna@cambridgecourtgroup.com"), "ccws"), false);
  assert.equal(canSeeBranch(admin("aarna@cambridgecourtgroup.com"), "ccis"), true);
  assert.equal(canSeeBranch(admin("other@example.test"), "ccws"), true);
  // Everyone else follows the branches set for them in Admin.
  const lead = { sub: "lead@example.test", roles: ["auditor"], allowedAccounts: ["ccws"] };
  assert.deepEqual(["ccws", "ccis"].map((b) => canSeeBranch(lead, b)), [true, false]);
});

test("toSharedReport sends only the chosen branches and platforms, and no internals", () => {
  const cell = (value, notes = []) => ({ value, display: value, notes, progress: { pct: 10, status: "behind", actual: value } });
  const row = (brandKey, platform, weekly) => ({
    id: `${brandKey}-${platform}`, brandKey, brandLabel: brandKey, platform, metricKey: "views", metricLabel: "Views",
    targets: { weekly: "5k" }, weekly, monthly: cell(1), unfollowers: "", removed: null,
    source: "SECRET-source", notes: ["SECRET-note"],
  });
  const report = {
    week: { startDate: "2026-12-07" }, month: {}, fetchedAt: "x", sheetUrl: "SECRET-sheet",
    warnings: [{ message: "SECRET-warning" }],
    brands: [{ brandKey: "ccis", label: "CCIS", account: "SECRET" }, { brandKey: "skillizee", label: "SkilliZee" }],
    rows: [
      row("ccis", "instagram", cell(5, ["organic part isn't known"])),
      row("ccis", "youtube", cell(5)),
      { ...row("ccis", "instagram", cell(null, ["SECRET-reason"])), id: "missing" },
      row("skillizee", "instagram", cell(5)),
    ],
    boosts: [{ brandKey: "ccis", title: "A", organic: { views: "SECRET" } }, { brandKey: "skillizee", title: "B" }],
    boosted: [
      { brandKey: "ccis", platform: "instagram", views: { weekly: 9, monthly: 12 }, source: "SECRET" },
      { brandKey: "ccis", platform: "youtube", views: { weekly: 1, monthly: 1 } },
      { brandKey: "skillizee", platform: "instagram", views: { weekly: 1, monthly: 1 } },
    ],
    posts: [
      {
        brandKey: "ccis", brandLabel: "CCIS", platform: "instagram",
        items: [{ id: "1", title: "P", views: 5, interactions: "SECRET-interactions", boosted: false }],
        average: { posts: 1, values: { views: 5 }, extra: "SECRET" },
      },
      { brandKey: "ccis", platform: "youtube", items: [], average: { posts: 0, values: {} } },
      { brandKey: "skillizee", platform: "instagram", items: [], average: { posts: 0, values: {} } },
    ],
  };
  const shared = toSharedReport(report, { brandKeys: ["ccis"], platforms: ["instagram"], name: "SECRET-label", createdBy: "SECRET-email", token: "SECRET-token" });
  assert.deepEqual(shared.brands, [{ brandKey: "ccis", label: "CCIS" }]);
  assert.deepEqual(shared.rows.map((r) => r.id), ["ccis-instagram", "missing"]);
  assert.deepEqual(shared.rows.map((r) => r.notes), [["organic part isn't known"], []]);
  // Null, not missing: a visitor sees "Not available", never a blank or 0.
  assert.deepEqual([shared.rows[0].unfollowersWeek, shared.rows[0].unfollowersMonth], [null, null]);
  assert.deepEqual(shared.boosts.map((b) => b.title), ["A"]);
  assert.deepEqual(shared.boosted.map((b) => [b.brandKey, b.platform, b.views.weekly]), [["ccis", "instagram", 9]]);
  assert.deepEqual(shared.posts.map((p) => `${p.brandKey}:${p.platform}`), ["ccis:instagram"]);
  assert.deepEqual([shared.posts[0].items[0].views, shared.posts[0].average.values], [5, { views: 5 }]);
  assert.doesNotMatch(JSON.stringify(shared), /SECRET|skillizee/i);
  assert.deepEqual(toSharedReport(report, { brandKeys: ["ccis"], platforms: ["youtube"] }).boosts, []);
});
