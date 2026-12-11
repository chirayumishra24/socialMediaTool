"use client";

import { createContext, useContext, useState, useEffect } from "react";
import {
  isSuperAdmin as checkSuperAdmin,
  isSmeRole,
  isAuditorRole,
  hasToolAccess,
  hasFullStudioAccess,
  canAccessInstagramAnalytics,
  canAccessYoutubeAnalytics,
  canAccessTargets,
  canAccessLinkedinTool,
  canAccessPodcastTool,
  canAccessAccount,
} from "./auth/roles";

const AuthContext = createContext(null);

/**
 * The session lives in an httpOnly cookie set by the server; this context only
 * mirrors the public user record from /api/auth/me. Nothing credential-like is
 * kept in localStorage.
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const bootstrap = async () => {
      // Older builds kept the user and base64(email:password) in localStorage.
      localStorage.removeItem("skilizee_user");
      localStorage.removeItem("skilizee_sso");

      const url = new URL(window.location.href);
      const ssoToken = url.searchParams.get("sso_token");
      const legacySso = url.searchParams.get("sso");
      if (ssoToken || legacySso) {
        url.searchParams.delete("sso_token");
        url.searchParams.delete("sso");
        window.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
      }

      try {
        if (ssoToken) {
          await postForUser("/api/auth/sso", { token: ssoToken });
          return;
        }
        if (legacySso) {
          // Sibling tools that have not moved to sso_token still send
          // base64(email:password). Accept it, but never store it.
          const decoded = atob(legacySso);
          const sep = decoded.indexOf(":");
          if (sep > 0) {
            await login(decoded.slice(0, sep), decoded.slice(sep + 1));
            return;
          }
        }
      } catch (e) {
        console.error("SSO sign-in failed:", e.message);
      }

      await loadCurrentUser();
    };

    bootstrap().finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const postForUser = async (endpoint, body) => {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.user) {
      throw new Error(data.error || "Sign-in failed");
    }
    setUser(data.user);
    return data.user;
  };

  /** Sync with the server session; signs the UI out if the cookie is gone. */
  const loadCurrentUser = async () => {
    try {
      const res = await fetch("/api/auth/me");
      const data = await res.json().catch(() => ({}));
      setUser(res.ok && data.user ? data.user : null);
    } catch (err) {
      console.error("Error loading session:", err);
      setUser(null);
    }
  };

  const login = (email, password) => postForUser("/api/auth/login", { email, password });

  const logout = async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    setUser(null);
    window.location.href = "/?login=true";
  };

  const isSuperAdminUser = checkSuperAdmin(user);
  const isSme = isSmeRole(user);
  const isAuditor = isAuditorRole(user);
  const hasAccess = hasToolAccess(user);
  const hasFullStudio = hasFullStudioAccess(user);
  const canInstagramAnalytics = canAccessInstagramAnalytics(user);
  const canYoutubeAnalytics = canAccessYoutubeAnalytics(user);
  const canTargets = canAccessTargets(user);
  const canLinkedinTool = canAccessLinkedinTool(user);
  const canPodcastTool = canAccessPodcastTool(user);
  const roleLabel = isSuperAdminUser
    ? "Super Admin"
    : isSme
    ? "SME"
    : isAuditor
    ? "Auditor"
    : canInstagramAnalytics || canYoutubeAnalytics
    ? "Analytics"
    : "Member";

  return (
    <AuthContext.Provider
      value={{
        user,
        login,
        logout,
        loading,
        isSuperAdmin: isSuperAdminUser,
        isSme,
        isAuditor,
        hasAccess,
        hasFullStudio,
        canInstagramAnalytics,
        canYoutubeAnalytics,
        canTargets,
        canLinkedinTool,
        canPodcastTool,
        roleLabel,
        canAccessAccount: (accountId) => canAccessAccount(user, accountId),
        refreshUser: loadCurrentUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
