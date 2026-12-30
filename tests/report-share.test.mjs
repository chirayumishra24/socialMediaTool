import { test } from "node:test";
import assert from "node:assert/strict";
import { isShareExpired, isShareToken, isShareableWeek, toSharedReport, validateShareInput } from "../src/lib/report-share-core.js";
import { isPublicApiRequest } from "../src/lib/auth/core.js";
import { canOpenReport, canSeeBranch, cleanReportBranches, isReportAdmin, reportBranchesOf } from "../src/lib/report-access.js";
import { PROTECTED_SUPER_ADMINS, isSuperAdmin } from "../src/lib/auth/roles.js";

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

test("report admins see every branch; everyone else only the branches ticked for them", () => {
  for (const email of ["pa1@skillizee.io", "pa2@skillizee.io", "tech@skillizee.io", "aarna@cambridgecourtgroup.com", "shaliniccws@gmail.com"]) {
    assert.equal(isReportAdmin({ email }), true, email);
    assert.equal(isReportAdmin({ sub: email.toUpperCase() }), true, "session claims, any case");
    assert.deepEqual(["skillizee", "ccis", "ccws", "lata-maam"].map((b) => canSeeBranch({ email }, b)), [true, true, true, true]);
  }
  // A tool Super Admin outside the list follows the report picker like everyone else.
  const toolAdmin = { email: "other@example.test", isAdmin: true, roles: ["superadmin"], allowedAccounts: [] };
  assert.deepEqual([isReportAdmin(toolAdmin), canOpenReport(toolAdmin), canSeeBranch(toolAdmin, "ccis")], [false, false, false]);
  // Allowed brand accounts don't give report access; the report picker does.
  const lead = { email: "lead@example.test", roles: ["auditor"], allowedAccounts: ["ccis"], reportBranches: ["ccws"] };
  assert.deepEqual(["ccws", "ccis"].map((b) => canSeeBranch(lead, b)), [true, false]);
  assert.equal(canOpenReport(lead), true);
  assert.equal(canOpenReport({ email: "new@example.test", reportBranches: [] }), false);
  assert.equal(canSeeBranch(null, "ccis"), false);
});

test("cleanReportBranches keeps known branches only, in a fixed order", () => {
  assert.deepEqual(cleanReportBranches(["ccws", "nope", "ccis", "ccws"]), ["ccis", "ccws"]);
  assert.deepEqual(cleanReportBranches("ccis"), []);
  assert.deepEqual(cleanReportBranches(undefined), []);
  // Accounts added in Admin are known too when the server passes the full list.
  assert.deepEqual(cleanReportBranches(["new-school", "nope"], ["ccis", "new-school"]), ["new-school"]);
  const user = { email: "x@example.test", reportBranches: ["new-school", 7, ""] };
  assert.deepEqual([reportBranchesOf(user), canSeeBranch(user, "new-school")], [["new-school"], true]);
});

test("the five permanent Super Admins run the whole tool and see every report branch", () => {
  assert.deepEqual(PROTECTED_SUPER_ADMINS, [
    "pa1@skillizee.io", "pa2@skillizee.io", "tech@skillizee.io", "aarna@cambridgecourtgroup.com", "shaliniccws@gmail.com",
  ]);
  for (const email of PROTECTED_SUPER_ADMINS) assert.equal(isReportAdmin({ email }), true, email);
  // db.js marks their records isAdmin + superadmin; that is what isSuperAdmin reads.
  assert.equal(isSuperAdmin({ sub: "tech@skillizee.io", isAdmin: true, roles: ["superadmin", "admin"] }), true);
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

test("a shared link shows the podcasts only when it was made for them, without internals", () => {
  const item = { id: "v", title: "Episode 1", permalink: "https://youtube.com/watch?v=v", publishedAt: "2026-12-08T00:00:00Z", clip: false, school: "ccws", views: 5, likes: 1, comments: 0 };
  const cell = { episodes: 1, views: 5, likes: 1, comments: 0, clips: 0 };
  const podcasts = {
    schools: [{ key: "ccws", label: "CCWS" }], rows: [{ school: "ccws", label: "CCWS", weekly: cell, monthly: null, targets: { weekly: { views: { target: "10", difference: -5, status: "behind" } }, monthly: {} } }],
    total: { weekly: cell, monthly: null, targets: { weekly: {}, monthly: {} } }, unknownTargets: ["SECRET"], items: { weekly: [{ ...item, setBy: "SECRET" }], monthly: [] }, unreadable: [], setBy: "SECRET",
  };
  const report = { week: {}, month: {}, fetchedAt: "x", brands: [], rows: [], boosts: [], podcasts };
  const shared = toSharedReport(report, { brandKeys: ["podcasts"], platforms: ["youtube"] });
  assert.deepEqual(shared.podcasts.items.weekly, [item]);
  assert.deepEqual(shared.podcasts.rows, podcasts.rows);
  assert.doesNotMatch(JSON.stringify(shared), /SECRET/);
  assert.equal(toSharedReport(report, { brandKeys: ["ccis"], platforms: ["youtube"] }).podcasts, null);
  assert.deepEqual(toSharedReport({ ...report, podcasts: { error: "Down" } }, { brandKeys: ["podcasts"], platforms: ["youtube"] }).podcasts, { error: "Down" });
});
