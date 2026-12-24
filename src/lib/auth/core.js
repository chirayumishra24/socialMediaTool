/**
 * Pure auth primitives: password hashing, signed tokens, API access rules.
 *
 * Only `node:crypto` — no Next.js imports — so this module runs in route
 * handlers, in `src/proxy.js` (Node runtime in Next 16) and under `node --test`.
 */
import crypto from "node:crypto";

// ─── Passwords ───────────────────────────────────────────────────────────────

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

/** Hash a password as `scrypt$N$r$p$salt$hash` (base64url fields). */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const { N, r, p, keylen } = SCRYPT;
  const hash = crypto.scryptSync(String(password), salt, keylen, { N, r, p });
  return ["scrypt", N, r, p, salt.toString("base64url"), hash.toString("base64url")].join("$");
}

/** Constant-time check of a password against a `hashPassword` value. */
export function verifyPassword(password, stored) {
  if (typeof password !== "string" || typeof stored !== "string") return false;
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  try {
    const [, N, r, p, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, "base64url");
    if (expected.length === 0) return false;
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, "base64url"), expected.length, {
      N: Number(N),
      r: Number(r),
      p: Number(p),
      maxmem: 64 * 1024 * 1024,
    });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Constant-time string comparison (hashes first so lengths always match). */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ha = crypto.createHash("sha256").update(a).digest();
  const hb = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

/**
 * Check a login attempt against a stored user record.
 *
 * `skilizee_users` is shared with the LinkedIn and Podcast tools, which still
 * read and write the plaintext `password` field. While that field exists it is
 * authoritative — a sibling tool may have changed it — and `passwordHash` is
 * kept in step so the plaintext can be dropped once those tools migrate.
 *
 * @returns {{ ok: boolean, refreshHash: boolean }}
 */
export function checkUserPassword(user, password) {
  if (!user || typeof password !== "string" || password.length === 0) {
    return { ok: false, refreshHash: false };
  }
  if (typeof user.password === "string") {
    const ok = safeEqual(user.password, password);
    const hashCurrent = ok && verifyPassword(password, user.passwordHash);
    return { ok, refreshHash: ok && !hashCurrent };
  }
  return { ok: verifyPassword(password, user.passwordHash), refreshHash: false };
}

/** Strip credential fields before a user record leaves the server. */
export function toPublicUser(user) {
  if (!user) return null;
  const { password: _password, passwordHash: _passwordHash, ...rest } = user;
  return rest;
}

// ─── Login throttling ────────────────────────────────────────────────────────
//
// Record shape: { failures, windowStart, lockedUntil } (epoch ms).
// Per email: stops guessing one account. Per IP: stops spraying many accounts.

export const LOGIN_POLICY = {
  windowMs: 15 * 60 * 1000,
  lockMs: 15 * 60 * 1000,
  maxPerEmail: 5,
  maxPerIp: 20,
};

/** Milliseconds until `record` unlocks (0 = not locked). */
export function lockRemainingMs(record, now = Date.now()) {
  if (!record?.lockedUntil) return 0;
  return Math.max(0, record.lockedUntil - now);
}

/** The record after one more failed attempt; locks once `maxFailures` is reached. */
export function nextFailureRecord(record, maxFailures, now = Date.now(), policy = LOGIN_POLICY) {
  const expired =
    !record ||
    now - (record.windowStart || 0) > policy.windowMs ||
    (record.lockedUntil && now >= record.lockedUntil);
  const failures = expired ? 1 : (record.failures || 0) + 1;
  return {
    failures,
    windowStart: expired ? now : record.windowStart,
    lockedUntil: failures >= maxFailures ? now + policy.lockMs : 0,
  };
}

/** Stable, non-reversible document key for an email or IP. */
export function throttleKey(kind, value) {
  const digest = crypto.createHash("sha256").update(String(value).toLowerCase().trim()).digest("hex");
  return `${kind}_${digest.slice(0, 40)}`;
}

// ─── Signed tokens ───────────────────────────────────────────────────────────
//
// Format: `v1.<base64url(JSON claims)>.<base64url(HMAC-SHA256(secret, "v1.<claims>"))>`
// Claims always carry `aud` (audience) and `exp` (unix seconds).

const TOKEN_VERSION = "v1";

function hmac(secret, data) {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function signToken(claims, secret, { audience, ttlSeconds, now = Date.now() }) {
  if (!secret) throw new Error("signToken: secret is required");
  if (!audience) throw new Error("signToken: audience is required");
  const body = {
    ...claims,
    aud: audience,
    iat: Math.floor(now / 1000),
    exp: Math.floor(now / 1000) + ttlSeconds,
  };
  const payload = `${TOKEN_VERSION}.${Buffer.from(JSON.stringify(body)).toString("base64url")}`;
  return `${payload}.${hmac(secret, payload)}`;
}

/** @returns {object|null} the claims, or null if the token is invalid, expired or for another audience */
export function verifyToken(token, secret, { audience, now = Date.now() }) {
  if (typeof token !== "string" || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;

  const payload = `${parts[0]}.${parts[1]}`;
  const expected = Buffer.from(hmac(secret, payload));
  const presented = Buffer.from(parts[2]);
  if (expected.length !== presented.length || !crypto.timingSafeEqual(expected, presented)) return null;

  let claims;
  try {
    claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!claims || claims.aud !== audience) return null;
  if (typeof claims.exp !== "number" || claims.exp <= Math.floor(now / 1000)) return null;
  return claims;
}

// ─── API access rules (used by src/proxy.js) ─────────────────────────────────

/**
 * Requests that carry their own credential and must reach the route without a
 * session: login, SSO exchange, the cron sweep (CRON_SECRET), the Meta OAuth
 * redirect (nonce cookie), shared report links (random token in the path,
 * read-only), and the legacy `?check=true` cron ping.
 */
export function isPublicApiRequest({ pathname, method, searchParams }) {
  if (pathname.startsWith("/api/cron/")) return true;
  if (method === "GET" && pathname === "/api/sheets/weekly-report") return true;
  if (method === "GET" && /^\/api\/shared-report\/[^/]+$/.test(pathname)) return true;
  if (method === "POST" && ["/api/auth/login", "/api/auth/logout", "/api/auth/sso"].includes(pathname)) return true;
  if (method === "GET" && (pathname === "/api/meta/auth/callback" || pathname === "/api/youtube/auth/callback")) return true;
  if (method === "GET" && pathname === "/api/meta/schedule" && searchParams?.get("check") === "true") return true;
  return false;
}

import {
  TOOL_ROLES,
  isSuperAdmin,
  isSmeRole,
  isAuditorRole,
  hasToolAccess,
  hasFullStudioAccess,
  canAccessInstagramAnalytics,
  canAccessYoutubeAnalytics,
  canAccessTargets,
  canAccessLinkedinTool,
  canAccessPodcastTool,
  canIssueSsoTokenForTarget,
  canAccessAccount,
} from "./roles.js";

export {
  TOOL_ROLES,
  isSuperAdmin,
  isSmeRole,
  isAuditorRole,
  hasToolAccess,
  hasFullStudioAccess,
  canAccessInstagramAnalytics,
  canAccessYoutubeAnalytics,
  canAccessTargets,
  canAccessLinkedinTool,
  canAccessPodcastTool,
  canIssueSsoTokenForTarget,
  canAccessAccount,
};

const INSTAGRAM_ANALYTICS_API_PATHS = [
  "/api/meta/status",
  "/api/meta/insights",
  "/api/meta/insights/overview",
  "/api/meta/insights/deep",
  "/api/meta/instagram/scrape",
  "/api/meta/facebook/posts",
  "/api/meta/facebook/insights",
  "/api/meta/insights/posts",
  "/api/meta/insights/stories",
];

/**
 * Decide a non-public /api request given verified session claims (or null).
 * @returns {{ allow: true } | { allow: false, status: number, error: string }}
 */
export function decideApiAccess({ pathname, session }) {
  if (!session) return { allow: false, status: 401, error: "Not signed in" };
  // Any signed-in user: who-am-I, account list, and SSO hand-off to sibling tools.
  if (pathname.startsWith("/api/auth/") || pathname === "/api/accounts") return { allow: true };
  // The target report and its shared links: the routes check report access
  // (src/lib/report-auth.js), which is separate from the tool's roles.
  if (pathname === "/api/targets/report" || pathname === "/api/admin/report-shares") return { allow: true };
  if (pathname.startsWith("/api/admin/")) {
    return isSuperAdmin(session)
      ? { allow: true }
      : { allow: false, status: 403, error: "Super Admin access required" };
  }
  if (!hasToolAccess(session)) {
    return { allow: false, status: 403, error: "No access to the Social Media Tool" };
  }
  if (hasFullStudioAccess(session)) return { allow: true };

  // Analytics / Auditor read-only restrictions
  if (pathname.startsWith("/api/targets")) {
    return canAccessTargets(session)
      ? { allow: true }
      : { allow: false, status: 403, error: "Targets access required" };
  }
  if (pathname.startsWith("/api/youtube/analytics")) {
    return canAccessYoutubeAnalytics(session)
      ? { allow: true }
      : { allow: false, status: 403, error: "YouTube Analytics access required" };
  }
  // Daily history: the route itself checks the Instagram or YouTube scope
  // for the platform requested.
  if (pathname === "/api/analytics/history") {
    return canAccessInstagramAnalytics(session) || canAccessYoutubeAnalytics(session)
      ? { allow: true }
      : { allow: false, status: 403, error: "Analytics access required" };
  }
  if (INSTAGRAM_ANALYTICS_API_PATHS.includes(pathname)) {
    return canAccessInstagramAnalytics(session)
      ? { allow: true }
      : { allow: false, status: 403, error: "Instagram Analytics access required" };
  }

  return {
    allow: false,
    status: 403,
    error: "Auditor / analytics-only account cannot access studio or publishing endpoints",
  };
}
