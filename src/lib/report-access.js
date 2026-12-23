import { canAccessAccount } from "./auth/roles.js";

/** Whether this session may see a branch in the target report and its links. */
export function canSeeBranch(session, brandKey, accountId = brandKey) {
  return canAccessAccount(session, accountId);
}
