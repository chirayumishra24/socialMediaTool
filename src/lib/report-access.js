import { canAccessAccount } from "./auth/roles.js";

/**
 * Branches kept out of the target report for particular logins. Needed for
 * Super Admins, whose access ignores the `allowedAccounts` list.
 */
const HIDDEN_BRANCHES = {
  "aarna@cambridgecourtgroup.com": ["ccws"],
};

/** Whether this session may see a branch in the target report and its links. */
export function canSeeBranch(session, brandKey, accountId = brandKey) {
  const hidden = HIDDEN_BRANCHES[String(session?.sub || "").toLowerCase().trim()] || [];
  if (hidden.includes(brandKey) || hidden.includes(accountId)) return false;
  return canAccessAccount(session, accountId);
}
