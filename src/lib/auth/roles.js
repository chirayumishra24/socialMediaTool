/**
 * Client- and server-safe role & account permission helpers (no Node built-ins).
 *
 * Role model:
 * - `superadmin` (`isAdmin: true`): Full tool + ID creation (Admin Portal) + Achieved Targets
 * - `sme` (also honors legacy `social_media`): Complete tool EXCEPT ID creation + Target Sheet
 * - `auditor`: Read-only analytics across Instagram, YouTube, and Targets
 * - `analytics_instagram`: Read-only Instagram analytics
 * - `analytics_youtube`: Read-only YouTube analytics
 */

/** Permanent Super Admins of the whole tool: they can't be deleted or demoted, and see every report branch. */
export const PROTECTED_SUPER_ADMINS = [
  "pa1@skillizee.io",
  "pa2@skillizee.io",
  "tech@skillizee.io",
  "aarna@cambridgecourtgroup.com",
  "shaliniccws@gmail.com",
];

export const TOOL_ROLES = [
  "superadmin",
  "sme",
  "social_media",
  "auditor",
  "analytics_instagram",
  "analytics_youtube",
];

function rolesOf(claims) {
  return Array.isArray(claims?.roles) ? claims.roles : [];
}

/** True for Super Admins (PROTECTED_SUPER_ADMINS, whose records always carry it, or `isAdmin`). */
export function isSuperAdmin(claims) {
  if (!claims) return false;
  const roles = rolesOf(claims);
  return Boolean(claims.isAdmin || roles.includes("superadmin"));
}

/** True for SME (Social Media Manager). */
export function isSmeRole(claims) {
  if (!claims) return false;
  const roles = rolesOf(claims);
  return roles.includes("sme") || roles.includes("social_media");
}

/** True for Analytics Auditor (all analytics read-only, no studio/publishing/admin). */
export function isAuditorRole(claims) {
  if (!claims) return false;
  return rolesOf(claims).includes("auditor");
}

/** Social Media Tool access: any recognized tool/analytics role or superadmin. */
export function hasToolAccess(claims) {
  if (!claims) return false;
  if (isSuperAdmin(claims)) return true;
  const roles = rolesOf(claims);
  return TOOL_ROLES.some((r) => roles.includes(r));
}

/** Complete tool access (Studio, Research, Composer, Calendar, Analytics, Targets) — SuperAdmin & SME. */
export function hasFullStudioAccess(claims) {
  if (!claims) return false;
  return isSuperAdmin(claims) || isSmeRole(claims);
}

/** Instagram analytics (Instagram Analytics, Profile Audit, Channel Analytics). */
export function canAccessInstagramAnalytics(claims) {
  if (!claims) return false;
  if (hasFullStudioAccess(claims) || isAuditorRole(claims)) return true;
  return rolesOf(claims).includes("analytics_instagram");
}

/** YouTube channel analytics access. */
export function canAccessYoutubeAnalytics(claims) {
  if (!claims) return false;
  if (hasFullStudioAccess(claims) || isAuditorRole(claims)) return true;
  return rolesOf(claims).includes("analytics_youtube");
}

/** Target Dashboard access: SuperAdmin, SME, and Auditor. */
export function canAccessTargets(claims) {
  if (!claims) return false;
  return hasFullStudioAccess(claims) || isAuditorRole(claims);
}

/** Sibling LinkedIn Growth Tool access (`linkedin` role or Super Admin). */
export function canAccessLinkedinTool(claims) {
  if (!claims) return false;
  return isSuperAdmin(claims) || rolesOf(claims).includes("linkedin");
}

/** Sibling AI Podcast Studio access (`podcast` role or Super Admin). */
export function canAccessPodcastTool(claims) {
  if (!claims) return false;
  return isSuperAdmin(claims) || rolesOf(claims).includes("podcast");
}

/** Server/client check for sibling SSO target authorization. */
export function canIssueSsoTokenForTarget(claims, target = "") {
  if (!claims) return false;
  if (isSuperAdmin(claims)) return true;
  const clean = String(target || "").toLowerCase().trim();
  if (clean === "linkedin") return canAccessLinkedinTool(claims);
  if (clean === "podcast") return canAccessPodcastTool(claims);
  if (clean === "social_media") return hasToolAccess(claims);
  // Unknown/omitted target: only users with at least one sibling tool role may hop.
  return canAccessLinkedinTool(claims) || canAccessPodcastTool(claims);
}

/** Whether a user may read/act on `accountId` (empty allowedAccounts = all accounts). */
export function canAccessAccount(claims, accountId) {
  if (!claims) return false;
  if (isSuperAdmin(claims)) return true;
  const allowed = Array.isArray(claims.allowedAccounts) ? claims.allowedAccounts : [];
  return allowed.length === 0 || allowed.includes(accountId);
}
