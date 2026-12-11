"use client";

/**
 * Navigate to a sibling Skilizee tool, carrying a 60-second signed token
 * (`?sso_token=`) instead of credentials. Blocks navigation when the server
 * denies access (403); falls back to opening the plain URL only when SSO is
 * unconfigured (503).
 */
export async function openSiblingApp(baseUrl, targetTool = "") {
  try {
    const endpoint = targetTool
      ? `/api/auth/sso?target=${encodeURIComponent(targetTool)}`
      : "/api/auth/sso";
    const res = await fetch(endpoint);
    const data = await res.json().catch(() => ({}));
    if (res.status === 403 || res.status === 401) {
      return { ok: false, error: data.error || "Access denied for this tool" };
    }
    if (res.ok && data.token) {
      const target = new URL(baseUrl);
      target.searchParams.set("sso_token", data.token);
      window.location.href = target.toString();
      return { ok: true };
    }
  } catch (err) {
    console.warn("SSO token unavailable, opening without it:", err.message);
  }
  window.location.href = baseUrl;
  return { ok: true };
}
