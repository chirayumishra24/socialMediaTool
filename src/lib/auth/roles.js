/**
 * Client- and server-safe role & account permission helpers (no Node built-ins).
 */

export const TOOL_ROLES = ["social_media", "analytics_instagram", "analytics_youtube"];

function rolesOf(claims) {
  return Array.isArray(claims?.roles) ? claims.roles : [];
}

/** Social Media Tool access: full `social_media`, any analytics role, or an admin. */
export function hasToolAccess(claims) {
  if (!claims) return false;
  if (claims.isAdmin) return true;
  const roles = rolesOf(claims);
  return TOOL_ROLES.some((r) => roles.includes(r));
}

/** Full studio, research, calendar, and publishing access. */
export function hasFullStudioAccess(claims) {
  return Boolean(claims && (claims.isAdmin || rolesOf(claims).includes("social_media")));
}

/** Instagram analytics (Dashboard, Campaigns, Channel Analytics, Profile Audit). */
export function canAccessInstagramAnalytics(claims) {
  if (!claims) return false;
  if (hasFullStudioAccess(claims)) return true;
  return rolesOf(claims).includes("analytics_instagram");
}

/** YouTube channel analytics access. */
export function canAccessYoutubeAnalytics(claims) {
  if (!claims) return false;
  if (hasFullStudioAccess(claims)) return true;
  return rolesOf(claims).includes("analytics_youtube");
}

/** Whether a user may read/act on `accountId` (empty allowedAccounts = all accounts). */
export function canAccessAccount(claims, accountId) {
  if (!claims) return false;
  if (claims.isAdmin) return true;
  const allowed = Array.isArray(claims.allowedAccounts) ? claims.allowedAccounts : [];
  return allowed.length === 0 || allowed.includes(accountId);
}
