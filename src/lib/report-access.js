/**
 * Who may see which branch in the target report and its shared links.
 * Client- and server-safe. `user` is a user record ({ email }) or session claims ({ sub }).
 *
 * Report admins (the tool's permanent Super Admins) see every branch and make
 * shared links. Everyone else sees only the branches ticked under "Report
 * access" for them in Admin -> Users, none by default. This is separate from the
 * tool's other roles and allowed accounts.
 */
import { PROTECTED_SUPER_ADMINS } from "./auth/roles.js";

export const REPORT_ADMINS = PROTECTED_SUPER_ADMINS;

/** The only people who may set targets for a week or month. pa1 is a report admin but isn't one of them. */
export const TARGET_EDITORS = ["pa2@skillizee.io", "tech@skillizee.io", "aarna@cambridgecourtgroup.com", "shaliniccws@gmail.com"];

/** The Podcasts section: given, shared and hidden like a branch, but not one. */
export const PODCASTS_KEY = "podcasts";

/**
 * The sheet's branches and the Podcasts section. The full list, with every account added in Admin, comes
 * from listReportBrands() on the server; this is the fallback when it can't load.
 */
export const REPORT_BRANCHES = [
  { brandKey: "skillizee", label: "SkilliZee" },
  { brandKey: "ccis", label: "CCIS" },
  { brandKey: "ccws", label: "CCWS" },
  { brandKey: "lata-maam", label: "Lata Ma'am" },
  { brandKey: PODCASTS_KEY, label: "Podcasts" },
];

const emailOf = (user) => String(user?.email || user?.sub || "").toLowerCase().trim();

export function isReportAdmin(user) {
  return REPORT_ADMINS.includes(emailOf(user));
}

export function canSetTargets(user) {
  return TARGET_EDITORS.includes(emailOf(user));
}

/** A clean list of known branch keys, for saving on a user. */
export function cleanReportBranches(input, known = REPORT_BRANCHES.map((b) => b.brandKey)) {
  return Array.isArray(input) ? known.filter((key) => input.includes(key)) : [];
}

/** The branch keys saved on a user. */
export function reportBranchesOf(user) {
  const saved = user?.reportBranches;
  return Array.isArray(saved) ? saved.filter((key) => typeof key === "string" && key) : [];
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
