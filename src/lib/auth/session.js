/**
 * Session cookie + SSO token glue for route handlers and src/proxy.js.
 *
 * The browser holds only an httpOnly, HMAC-signed cookie. Identity, roles and
 * admin status come from the cookie (signed by SESSION_SECRET), never from a
 * request header or body. Routes that act on live accounts call
 * `requireSession()` themselves as well as being gated by the proxy.
 */
import { NextResponse } from "next/server";
import {
  signToken,
  verifyToken,
  hasToolAccess,
  hasFullStudioAccess,
  canAccessInstagramAnalytics,
  canAccessYoutubeAnalytics,
  canAccessTargets,
  canAccessAccount,
  isSuperAdmin,
} from "./core";

export const SESSION_COOKIE = "skz_session";
const SESSION_AUDIENCE = "skilizee-session";
const SESSION_TTL_SECONDS = 12 * 60 * 60;

// Shared with the LinkedIn and Podcast tools — see docs/sso-token.md.
const SSO_AUDIENCE = "skilizee-sso";
const SSO_TTL_SECONDS = 60;

const warned = new Set();

/**
 * Read a signing secret. Production refuses to run without one; development
 * falls back to a fixed placeholder (with a warning) so `npm run dev` works.
 */
function readSecret(name) {
  const value = process.env[name];
  if (value) {
    if (value.length < 32) throw new Error(`${name} must be at least 32 characters.`);
    return value;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(`${name} is not configured.`);
  }
  if (!warned.has(name)) {
    console.warn(`[Auth] ${name} is not set — using an insecure development secret.`);
    warned.add(name);
  }
  return `insecure-development-only-${name}-placeholder`;
}

function sessionCookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

/** Attach a fresh session cookie for `user` (a public user record) to `response`. */
export function setSessionCookie(response, user) {
  const token = signToken(
    {
      sub: user.email,
      roles: user.roles || [],
      isAdmin: Boolean(user.isAdmin),
      allowedAccounts: Array.isArray(user.allowedAccounts) ? user.allowedAccounts : [],
    },
    readSecret("SESSION_SECRET"),
    { audience: SESSION_AUDIENCE, ttlSeconds: SESSION_TTL_SECONDS }
  );
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions(SESSION_TTL_SECONDS));
  return response;
}

export function clearSessionCookie(response) {
  response.cookies.set(SESSION_COOKIE, "", sessionCookieOptions(0));
  return response;
}

/**
 * Verified session claims `{ sub, roles, isAdmin, exp }`, or null.
 * Throws only when SESSION_SECRET is misconfigured.
 */
export function readSession(request) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  return verifyToken(token, readSecret("SESSION_SECRET"), { audience: SESSION_AUDIENCE });
}

/**
 * Route-level guard.
 *   requireSession(req)                     — Social Media Tool access (role or admin)
 *   requireSession(req, { anyUser: true })  — any signed-in user
 *   requireSession(req, { admin: true })    — admin claim (re-check the DB for admin writes)
 *
 * @returns {{ session: object } | { response: NextResponse }}
 */
export function requireSession(request, { admin = false, anyUser = false, scope = null, accountId = null } = {}) {
  let session;
  try {
    session = readSession(request);
  } catch (err) {
    return { response: NextResponse.json({ ok: false, error: err.message }, { status: 503 }) };
  }
  if (!session) {
    return { response: NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 }) };
  }
  if (admin && !isSuperAdmin(session)) {
    return { response: NextResponse.json({ ok: false, error: "Super Admin access required" }, { status: 403 }) };
  }
  if (!admin && !anyUser && !hasToolAccess(session)) {
    return { response: NextResponse.json({ ok: false, error: "No access to the Social Media Tool" }, { status: 403 }) };
  }
  if (scope === "studio" && !hasFullStudioAccess(session)) {
    return { response: NextResponse.json({ ok: false, error: "Studio access required" }, { status: 403 }) };
  }
  if (scope === "instagram_analytics" && !canAccessInstagramAnalytics(session)) {
    return { response: NextResponse.json({ ok: false, error: "Instagram Analytics access required" }, { status: 403 }) };
  }
  if (scope === "youtube_analytics" && !canAccessYoutubeAnalytics(session)) {
    return { response: NextResponse.json({ ok: false, error: "YouTube Analytics access required" }, { status: 403 }) };
  }
  if (scope === "targets" && !canAccessTargets(session)) {
    return { response: NextResponse.json({ ok: false, error: "Targets access required" }, { status: 403 }) };
  }
  if (accountId && !canAccessAccount(session, accountId)) {
    return { response: NextResponse.json({ ok: false, error: `No access to account '${accountId}'` }, { status: 403 }) };
  }
  return { session };
}

/** Short-lived token that tells a sibling tool who the user is — never the password. */
export function issueSsoToken(email) {
  return signToken({ sub: email }, readSecret("SSO_SECRET"), {
    audience: SSO_AUDIENCE,
    ttlSeconds: SSO_TTL_SECONDS,
  });
}

/** @returns {string|null} the email the token was issued for */
export function verifySsoToken(token) {
  const claims = verifyToken(token, readSecret("SSO_SECRET"), { audience: SSO_AUDIENCE });
  return typeof claims?.sub === "string" ? claims.sub : null;
}
