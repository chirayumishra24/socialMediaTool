/**
 * Pure rules behind the per-account "Check connection" report. The runner that
 * makes the Graph/YouTube calls lives in connection-health.js; everything here
 * is deterministic so it can be unit-tested.
 *
 * A check is { id, label, status: "pass"|"warn"|"fail"|"skip", detail, fix? }.
 */

const DAY_MS = 86_400_000;
export const EXPIRY_WARNING_DAYS = 7;

/** Permissions the analytics read path needs (publishing scopes are not required here). */
export const READ_SCOPES = [
  "instagram_basic",
  "instagram_manage_insights",
  "pages_show_list",
  "pages_read_engagement",
];

const toIso = (sec) => (Number(sec) > 0 ? new Date(Number(sec) * 1000).toISOString() : null);

/** Normalize a /debug_token response. Null when the call itself failed. */
export function parseDebugToken(payload) {
  const d = payload?.data;
  if (!d || payload?.error) return null;
  const neverExpires = Number(d.expires_at) === 0;
  return {
    isValid: Boolean(d.is_valid),
    neverExpires,
    expiresAt: neverExpires ? null : toIso(d.expires_at),
    dataAccessExpiresAt: toIso(d.data_access_expires_at),
    scopes: Array.isArray(d.scopes) ? d.scopes : [],
    appId: d.app_id ? String(d.app_id) : null,
    type: d.type || null,
    error: d.error?.message || null,
  };
}

export function missingReadScopes(scopes = []) {
  const have = new Set(scopes);
  return READ_SCOPES.filter((s) => !have.has(s));
}

const fmtDate = (iso) => new Date(iso).toISOString().slice(0, 10);

export function evaluateTokenCheck(info, now = Date.now()) {
  const label = "Access token";
  const renew = "Generate a new token, extend it in the Access Token Debugger and save it under Admin → Edit / Connect.";
  if (!info) {
    return {
      id: "token",
      label,
      status: "warn",
      detail: "Couldn't read the token's expiry from Meta.",
      fix: "Check it manually in the Access Token Debugger (developers.facebook.com/tools/debug/accesstoken).",
    };
  }
  if (!info.isValid) {
    return { id: "token", label, status: "fail", detail: info.error || "Meta says this token is invalid.", fix: renew };
  }
  if (info.neverExpires) {
    return { id: "token", label, status: "pass", detail: "Valid and never expires." };
  }
  const expires = Date.parse(info.expiresAt);
  if (!Number.isFinite(expires)) {
    return { id: "token", label, status: "warn", detail: "Valid, but Meta didn't report an expiry date.", fix: renew };
  }
  const days = Math.floor((expires - now) / DAY_MS);
  if (expires <= now) {
    return { id: "token", label, status: "fail", detail: `Expired on ${fmtDate(info.expiresAt)}.`, fix: renew };
  }
  if (days <= EXPIRY_WARNING_DAYS) {
    return {
      id: "token",
      label,
      status: "warn",
      detail: `Expires in ${days} days (${fmtDate(info.expiresAt)}).`,
      fix: renew,
    };
  }
  return { id: "token", label, status: "pass", detail: `Valid until ${fmtDate(info.expiresAt)} (${days} days).` };
}

export function evaluateScopesCheck(info) {
  const label = "Permissions";
  if (!info) return { id: "scopes", label, status: "skip", detail: "Token details unavailable." };
  const missing = missingReadScopes(info.scopes);
  if (!info.scopes.length) {
    return { id: "scopes", label, status: "skip", detail: "Meta didn't list this token's permissions." };
  }
  return missing.length
    ? {
        id: "scopes",
        label,
        status: "fail",
        detail: `Missing: ${missing.join(", ")}.`,
        fix: "Generate a new token with these permissions ticked in Graph API Explorer, then save it again.",
      }
    : { id: "scopes", label, status: "pass", detail: "All analytics permissions granted." };
}

export function evaluatePageLinkCheck(page, igAccountId) {
  const label = "Instagram ↔ Facebook Page link";
  const linkedId = page?.instagram_business_account?.id || null;
  const fix =
    "On the Facebook Page go to Settings → Linked accounts → Instagram and connect the account with its password, so no 'Review account connection' warning remains. This needs someone with full control of the Page.";
  if (!linkedId) {
    return {
      id: "page_link",
      label,
      status: "fail",
      detail: `Meta reports no Instagram account linked to the Page${page?.name ? ` "${page.name}"` : ""}. Views and profile visits will be refused.`,
      fix,
    };
  }
  if (igAccountId && linkedId !== String(igAccountId)) {
    return {
      id: "page_link",
      label,
      status: "fail",
      detail: `The Page is linked to Instagram ID ${linkedId}, but this account uses ${igAccountId}.`,
      fix: "Save the Instagram ID that the Page is linked to under Admin → Edit / Connect, or relink the Page.",
    };
  }
  return { id: "page_link", label, status: "pass", detail: `Page${page?.name ? ` "${page.name}"` : ""} is linked to this Instagram account.` };
}

export function summarizeChecks(checks = []) {
  if (checks.some((c) => c.status === "fail")) return "fail";
  if (checks.some((c) => c.status === "warn")) return "warn";
  return "pass";
}
