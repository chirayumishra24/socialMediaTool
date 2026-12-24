/**
 * Who may see which branch in the target report and its shared links.
 * Client- and server-safe. `user` is a user record ({ email }) or session claims ({ sub }).
 *
 * Report admins see every branch and make shared links. Everyone else sees only
 * the branches ticked under "Report access" for them in Admin -> Users, none by
 * default. This is separate from the tool's own roles and allowed accounts.
 */

export const REPORT_ADMINS = [
  "pa1@skillizee.io",
  "pa2@skillizee.io",
  "tech@skillizee.io",
  "aarna@cambridgecourtgroup.com",
  "shaliniccws@gmail.com",
];

/** The branches that can be given to someone, as the report names them. */
export const REPORT_BRANCHES = [
  { brandKey: "skillizee", label: "SkilliZee" },
  { brandKey: "ccis", label: "CCIS" },
  { brandKey: "ccws", label: "CCWS" },
  { brandKey: "lata-maam", label: "Lata Ma'am" },
];

const emailOf = (user) => String(user?.email || user?.sub || "").toLowerCase().trim();

export function isReportAdmin(user) {
  return REPORT_ADMINS.includes(emailOf(user));
}

/** A clean list of known branch keys, for saving on a user. */
export function cleanReportBranches(input) {
  const known = REPORT_BRANCHES.map((b) => b.brandKey);
  return Array.isArray(input) ? known.filter((key) => input.includes(key)) : [];
}

export function reportBranchesOf(user) {
  return cleanReportBranches(user?.reportBranches);
}

/** Whether this user may see a branch in the target report and its links. */
export function canSeeBranch(user, brandKey) {
  if (!user) return false;
  return isReportAdmin(user) || reportBranchesOf(user).includes(brandKey);
}

/** Whether this user may open /report at all. */
export function canOpenReport(user) {
  if (!user) return false;
  return isReportAdmin(user) || reportBranchesOf(user).length > 0;
}
