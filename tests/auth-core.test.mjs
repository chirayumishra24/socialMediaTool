import { test } from "node:test";
import assert from "node:assert/strict";
import {
  hashPassword,
  verifyPassword,
  safeEqual,
  checkUserPassword,
  toPublicUser,
  signToken,
  verifyToken,
  isPublicApiRequest,
  decideApiAccess,
  hasToolAccess,
  hasFullStudioAccess,
  canAccessInstagramAnalytics,
  canAccessYoutubeAnalytics,
  canAccessTargets,
  canAccessLinkedinTool,
  canAccessPodcastTool,
  canIssueSsoTokenForTarget,
  canAccessAccount,
  isSuperAdmin,
  LOGIN_POLICY,
  lockRemainingMs,
  nextFailureRecord,
  throttleKey,
} from "../src/lib/auth/core.js";

const SECRET = "test-secret-that-is-at-least-32-characters-long";

// ─── passwords ───────────────────────────────────────────────────────────────

test("hashPassword round-trips and salts each hash", () => {
  const a = hashPassword("correct horse");
  const b = hashPassword("correct horse");
  assert.notEqual(a, b);
  assert.ok(a.startsWith("scrypt$"));
  assert.equal(verifyPassword("correct horse", a), true);
  assert.equal(verifyPassword("wrong horse", a), false);
});

test("verifyPassword rejects malformed or missing hashes", () => {
  for (const bad of [undefined, null, "", "plaintext", "scrypt$1$2", "bcrypt$a$b$c$d$e", "scrypt$16384$8$1$$"]) {
    assert.equal(verifyPassword("x", bad), false, String(bad));
  }
});

test("safeEqual compares strings and rejects non-strings", () => {
  assert.equal(safeEqual("abc", "abc"), true);
  assert.equal(safeEqual("abc", "abcd"), false);
  assert.equal(safeEqual("abc", undefined), false);
});

test("checkUserPassword: plaintext stays authoritative while it exists", () => {
  const stale = hashPassword("old-password");
  // A sibling tool changed the plaintext; the hash is stale.
  const user = { password: "new-password", passwordHash: stale };
  assert.deepEqual(checkUserPassword(user, "new-password"), { ok: true, refreshHash: true });
  assert.deepEqual(checkUserPassword(user, "old-password"), { ok: false, refreshHash: false });
});

test("checkUserPassword: no refresh when the hash already matches", () => {
  const user = { password: "pw", passwordHash: hashPassword("pw") };
  assert.deepEqual(checkUserPassword(user, "pw"), { ok: true, refreshHash: false });
});

test("checkUserPassword: hash-only users (after plaintext is dropped)", () => {
  const user = { passwordHash: hashPassword("pw") };
  assert.deepEqual(checkUserPassword(user, "pw"), { ok: true, refreshHash: false });
  assert.deepEqual(checkUserPassword(user, "nope"), { ok: false, refreshHash: false });
});

test("checkUserPassword rejects empty input and missing users", () => {
  assert.equal(checkUserPassword(null, "pw").ok, false);
  assert.equal(checkUserPassword({ password: "" }, "").ok, false);
});

test("toPublicUser strips both credential fields", () => {
  const out = toPublicUser({ email: "a@b.c", password: "x", passwordHash: "y", roles: [] });
  assert.deepEqual(out, { email: "a@b.c", roles: [] });
  assert.equal(toPublicUser(null), null);
});

// ─── tokens ──────────────────────────────────────────────────────────────────

const opts = { audience: "skilizee-session", ttlSeconds: 60 };

test("signToken/verifyToken round-trip carries claims", () => {
  const token = signToken({ sub: "a@b.c", roles: ["social_media"] }, SECRET, opts);
  const claims = verifyToken(token, SECRET, { audience: opts.audience });
  assert.equal(claims.sub, "a@b.c");
  assert.deepEqual(claims.roles, ["social_media"]);
});

test("verifyToken rejects a tampered payload", () => {
  const token = signToken({ sub: "a@b.c", isAdmin: false }, SECRET, opts);
  const [v, , sig] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ sub: "a@b.c", isAdmin: true, aud: opts.audience, exp: 9e9 })).toString("base64url");
  assert.equal(verifyToken(`${v}.${forged}.${sig}`, SECRET, { audience: opts.audience }), null);
});

test("verifyToken rejects the wrong secret, audience, or an expired token", () => {
  const now = Date.now();
  const token = signToken({ sub: "a@b.c" }, SECRET, { ...opts, now });
  assert.equal(verifyToken(token, "another-secret-another-secret-another", { audience: opts.audience, now }), null);
  assert.equal(verifyToken(token, SECRET, { audience: "skilizee-sso", now }), null);
  assert.equal(verifyToken(token, SECRET, { audience: opts.audience, now: now + 61_000 }), null);
  assert.ok(verifyToken(token, SECRET, { audience: opts.audience, now: now + 30_000 }));
});

test("verifyToken rejects garbage", () => {
  for (const bad of [undefined, "", "a.b", "v1.a.b.c", "v2.e30.x", "v1.!!!.sig"]) {
    assert.equal(verifyToken(bad, SECRET, { audience: opts.audience }), null, String(bad));
  }
});

// ─── API access rules ────────────────────────────────────────────────────────

const req = (method, path) => {
  const url = new URL(path, "http://x");
  return { method, pathname: url.pathname, searchParams: url.searchParams };
};

test("public requests are limited to self-authenticating endpoints", () => {
  assert.equal(isPublicApiRequest(req("POST", "/api/auth/login")), true);
  assert.equal(isPublicApiRequest(req("POST", "/api/auth/sso")), true);
  assert.equal(isPublicApiRequest(req("GET", "/api/cron/publish-due")), true);
  assert.equal(isPublicApiRequest(req("GET", "/api/meta/auth/callback?code=x")), true);
  assert.equal(isPublicApiRequest(req("GET", "/api/youtube/auth/callback?code=x")), true);
  assert.equal(isPublicApiRequest(req("GET", "/api/meta/schedule?check=true")), true);

  assert.equal(isPublicApiRequest(req("GET", "/api/auth/sso")), false, "issuing an SSO token needs a session");
  assert.equal(isPublicApiRequest(req("GET", "/api/meta/schedule")), false);
  assert.equal(isPublicApiRequest(req("POST", "/api/meta/publish")), false);
  assert.equal(isPublicApiRequest(req("DELETE", "/api/meta/auth")), false);
  assert.equal(isPublicApiRequest(req("GET", "/api/admin/users")), false);
  assert.equal(isPublicApiRequest(req("GET", "/api/cron")), false);
});

test("decideApiAccess: no session is 401 everywhere", () => {
  for (const p of ["/api/meta/publish", "/api/admin/users", "/api/auth/me"]) {
    assert.equal(decideApiAccess({ pathname: p, session: null }).status, 401);
  }
});

test("decideApiAccess: roles gate tool and admin routes", () => {
  const member = { sub: "m", roles: ["social_media"], isAdmin: false };
  const linkedinOnly = { sub: "l", roles: ["linkedin"], isAdmin: false };
  const admin = { sub: "a", roles: [], isAdmin: true };

  assert.equal(decideApiAccess({ pathname: "/api/meta/publish", session: member }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/publish", session: linkedinOnly }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/meta/publish", session: admin }).allow, true);

  assert.equal(decideApiAccess({ pathname: "/api/admin/users", session: member }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/admin/users", session: admin }).allow, true);

  // A user without this tool's role can still ask who they are and hop to a sibling tool.
  assert.equal(decideApiAccess({ pathname: "/api/auth/me", session: linkedinOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/auth/sso", session: linkedinOnly }).allow, true);
});

test("decideApiAccess: the report routes check report access themselves", () => {
  const reportOnly = { sub: "r@example.test", roles: [], isAdmin: false };
  for (const p of ["/api/targets/report", "/api/admin/report-shares"]) {
    assert.equal(decideApiAccess({ pathname: p, session: reportOnly }).allow, true, p);
    assert.equal(decideApiAccess({ pathname: p, session: null }).status, 401, p);
  }
  // Nothing else opens up for them.
  for (const p of ["/api/targets", "/api/admin/users", "/api/admin/accounts", "/api/meta/publish"]) {
    assert.equal(decideApiAccess({ pathname: p, session: reportOnly }).status, 403, p);
  }
});

test("analytics-only roles gate Instagram/YouTube analytics vs full studio and account scope", () => {
  const igOnly = { sub: "ig@s.io", roles: ["analytics_instagram"], allowedAccounts: ["skillizee"], isAdmin: false };
  const ytOnly = { sub: "yt@s.io", roles: ["analytics_youtube"], isAdmin: false };

  assert.equal(hasToolAccess(igOnly), true);
  assert.equal(hasFullStudioAccess(igOnly), false);
  assert.equal(canAccessInstagramAnalytics(igOnly), true);
  assert.equal(canAccessYoutubeAnalytics(igOnly), false);
  assert.equal(canAccessAccount(igOnly, "skillizee"), true);
  assert.equal(canAccessAccount(igOnly, "other-brand"), false);
  assert.equal(canAccessAccount(ytOnly, "other-brand"), true);

  // IG analytics user gets IG endpoints, blocked from YouTube, studio, publish, and admin
  assert.equal(decideApiAccess({ pathname: "/api/meta/status", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/insights", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/insights/deep", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/instagram/scrape", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/youtube/analytics", session: igOnly }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/generate", session: igOnly }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/meta/publish", session: igOnly }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/admin/users", session: igOnly }).status, 403);

  // YT analytics user gets YouTube analytics, blocked from IG scrape & publishing
  assert.equal(decideApiAccess({ pathname: "/api/youtube/analytics", session: ytOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/instagram/scrape", session: ytOnly }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/meta/publish", session: ytOnly }).status, 403);

  // Daily history is open to either analytics role (the route checks the platform scope);
  // Facebook page insights follow the Instagram analytics role.
  assert.equal(decideApiAccess({ pathname: "/api/analytics/history", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/analytics/history", session: ytOnly }).allow, true);
  const linkedinOnly = { sub: "l", roles: ["linkedin"], isAdmin: false };
  assert.equal(decideApiAccess({ pathname: "/api/analytics/history", session: linkedinOnly }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/meta/facebook/insights", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/facebook/insights", session: ytOnly }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/meta/insights/posts", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/insights/stories", session: igOnly }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/insights/stories", session: ytOnly }).status, 403);

  // SME (Social Media Manager): complete tool + targets EXCEPT ID creation (/api/admin/*)
  const sme = { sub: "sme@skillizee.io", roles: ["sme", "social_media"], isAdmin: false };
  assert.equal(hasFullStudioAccess(sme), true);
  assert.equal(isSuperAdmin(sme), false);
  assert.equal(canAccessTargets(sme), true);
  assert.equal(decideApiAccess({ pathname: "/api/generate", session: sme }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/publish", session: sme }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/targets", session: sme }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/admin/users", session: sme }).status, 403);

  // Auditor: read-only analytics across Instagram, YouTube, and Targets; blocked from studio/admin
  const auditor = { sub: "audit@skillizee.io", roles: ["auditor"], isAdmin: false };
  assert.equal(hasFullStudioAccess(auditor), false);
  assert.equal(canAccessInstagramAnalytics(auditor), true);
  assert.equal(canAccessYoutubeAnalytics(auditor), true);
  assert.equal(canAccessTargets(auditor), true);
  assert.equal(decideApiAccess({ pathname: "/api/meta/insights/overview", session: auditor }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/youtube/analytics", session: auditor }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/targets", session: auditor }).allow, true);
  assert.equal(decideApiAccess({ pathname: "/api/generate", session: auditor }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/meta/publish", session: auditor }).status, 403);
  assert.equal(decideApiAccess({ pathname: "/api/admin/users", session: auditor }).status, 403);
});

// ─── login throttling ────────────────────────────────────────────────────────

test("nextFailureRecord locks on the Nth failure inside the window", () => {
  let rec = null;
  const t0 = 1_000_000;
  for (let i = 1; i <= 4; i++) {
    rec = nextFailureRecord(rec, 5, t0 + i * 1000);
    assert.equal(rec.failures, i);
    assert.equal(lockRemainingMs(rec, t0 + i * 1000), 0);
  }
  rec = nextFailureRecord(rec, 5, t0 + 5000);
  assert.equal(rec.failures, 5);
  assert.equal(lockRemainingMs(rec, t0 + 5000), LOGIN_POLICY.lockMs);
});

test("failures outside the window start a new count", () => {
  const t0 = 1_000_000;
  const old = { failures: 4, windowStart: t0, lockedUntil: 0 };
  const rec = nextFailureRecord(old, 5, t0 + LOGIN_POLICY.windowMs + 1);
  assert.deepEqual(rec, { failures: 1, windowStart: t0 + LOGIN_POLICY.windowMs + 1, lockedUntil: 0 });
});

test("an expired lock resets the count instead of re-locking at once", () => {
  const t0 = 1_000_000;
  const locked = { failures: 5, windowStart: t0, lockedUntil: t0 + 10 };
  assert.equal(lockRemainingMs(locked, t0 + 11), 0);
  assert.equal(nextFailureRecord(locked, 5, t0 + 11).failures, 1);
});

test("throttleKey is stable, case-insensitive and does not contain the input", () => {
  assert.equal(throttleKey("email", "A@B.com "), throttleKey("email", "a@b.com"));
  assert.notEqual(throttleKey("email", "a@b.com"), throttleKey("ip", "a@b.com"));
  assert.ok(!throttleKey("email", "a@b.com").includes("a@b"));
});

test("sibling SSO tool permissions reject unassigned users and enforce linkedin/podcast roles", () => {
  const analyticsUser = { sub: "amrita@x.org", roles: ["analytics_instagram", "analytics_youtube"], isAdmin: false };
  const linkedinUser = { sub: "li@x.org", roles: ["linkedin"], isAdmin: false };
  const podcastUser = { sub: "pod@x.org", roles: ["podcast"], isAdmin: false };
  const smeUser = { sub: "sme@x.org", roles: ["sme", "social_media"], isAdmin: false };
  const adminUser = { sub: "pa2@skillizee.io", roles: ["superadmin"], isAdmin: true };

  assert.equal(canAccessLinkedinTool(analyticsUser), false);
  assert.equal(canAccessPodcastTool(analyticsUser), false);
  assert.equal(canIssueSsoTokenForTarget(analyticsUser, "linkedin"), false);
  assert.equal(canIssueSsoTokenForTarget(analyticsUser, "podcast"), false);
  assert.equal(canIssueSsoTokenForTarget(analyticsUser, ""), false);

  assert.equal(canIssueSsoTokenForTarget(smeUser, "linkedin"), false);
  assert.equal(canIssueSsoTokenForTarget(smeUser, "podcast"), false);
  assert.equal(canIssueSsoTokenForTarget(smeUser, "social_media"), true);

  assert.equal(canIssueSsoTokenForTarget(linkedinUser, "linkedin"), true);
  assert.equal(canIssueSsoTokenForTarget(linkedinUser, "podcast"), false);
  assert.equal(canIssueSsoTokenForTarget(podcastUser, "podcast"), true);
  assert.equal(canIssueSsoTokenForTarget(podcastUser, "linkedin"), false);

  assert.equal(canIssueSsoTokenForTarget(adminUser, "linkedin"), true);
  assert.equal(canIssueSsoTokenForTarget(adminUser, "podcast"), true);
});
