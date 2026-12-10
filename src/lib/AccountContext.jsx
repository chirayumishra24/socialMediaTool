"use client";

import { createContext, useContext, useState, useEffect, useCallback } from "react";
import {
  BUILTIN_ACCOUNTS,
  DEFAULT_ACCOUNT_ID,
  getAccountById,
  getAllAccounts,
  registerDynamicAccounts,
} from "./accounts";
import { useAuth } from "./AuthContext";

const AccountContext = createContext(null);

const STORAGE_KEY = "skilizee_active_account";
const DYNAMIC_CACHE_KEY = "skilizee_dynamic_accounts_v1";

function filterAccountsForUser(allMap, user) {
  if (!user || user.isAdmin) return allMap;
  const allowed = Array.isArray(user.allowedAccounts) ? user.allowedAccounts : [];
  if (allowed.length === 0) return allMap;
  const filtered = {};
  for (const id of allowed) {
    if (allMap[id]) filtered[id] = allMap[id];
  }
  return Object.keys(filtered).length > 0 ? filtered : allMap;
}

export function AccountProvider({ children }) {
  const { user } = useAuth();
  const [allAccounts, setAllAccounts] = useState(() => ({ ...BUILTIN_ACCOUNTS }));
  const [activeAccountId, setActiveAccountId] = useState(DEFAULT_ACCOUNT_ID);
  const [accountsLoaded, setAccountsLoaded] = useState(false);

  // Hydrate cached dynamic accounts + saved selection on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const cachedRaw = localStorage.getItem(DYNAMIC_CACHE_KEY);
      if (cachedRaw) {
        const parsed = JSON.parse(cachedRaw);
        if (Array.isArray(parsed)) {
          const merged = registerDynamicAccounts(parsed, { replace: true });
          setAllAccounts(merged);
        }
      }
    } catch {
      // Ignore corrupt cache
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const merged = getAllAccounts();
      if (merged[saved]) setActiveAccountId(saved);
    }
  }, []);

  const refreshAccounts = useCallback(async () => {
    if (!user) return;
    try {
      const res = await fetch("/api/accounts");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !Array.isArray(data.accounts)) return;
      const merged = registerDynamicAccounts(data.accounts, { replace: true });
      setAllAccounts(merged);
      if (typeof window !== "undefined") {
        localStorage.setItem(DYNAMIC_CACHE_KEY, JSON.stringify(data.accounts));
      }
    } catch {
      // Keep cached/built-in accounts on transient failure
    } finally {
      setAccountsLoaded(true);
    }
  }, [user]);

  useEffect(() => {
    if (!user) {
      setAccountsLoaded(false);
      return;
    }
    refreshAccounts();
  }, [user, refreshAccounts]);

  const isRestrictedUser = Boolean(
    user && !user.isAdmin && Array.isArray(user.allowedAccounts) && user.allowedAccounts.length > 0
  );
  const hasAllowedAccountInMap = Boolean(
    isRestrictedUser && user.allowedAccounts.some((id) => Boolean(allAccounts[id]))
  );
  const accountsReady = !isRestrictedUser || hasAllowedAccountInMap || accountsLoaded;

  const accounts = filterAccountsForUser(allAccounts, user);
  const accountIds = Object.keys(accounts);
  const resolvedActiveId = accounts[activeAccountId]
    ? activeAccountId
    : accountIds[0] || DEFAULT_ACCOUNT_ID;

  const switchAccount = useCallback(
    (accountId) => {
      if (!accounts[accountId]) return;
      setActiveAccountId(accountId);
      if (typeof window !== "undefined") {
        localStorage.setItem(STORAGE_KEY, accountId);
      }
    },
    [accounts]
  );

  const activeAccount = accounts[resolvedActiveId] || getAccountById(resolvedActiveId);

  return (
    <AccountContext.Provider
      value={{
        activeAccount,
        activeAccountId: activeAccount.id,
        accountsReady,
        switchAccount,
        accounts,
        refreshAccounts,
      }}
    >
      {children}
    </AccountContext.Provider>
  );
}

export function useAccount() {
  const context = useContext(AccountContext);
  if (!context) {
    throw new Error("useAccount must be used within an AuthProvider / AccountProvider");
  }
  return context;
}

/**
 * Hook to get the current account's storage prefix.
 * Used by storage.js to scope localStorage keys.
 */
export function useAccountPrefix() {
  const { activeAccount } = useAccount();
  return activeAccount.storagePrefix;
}
