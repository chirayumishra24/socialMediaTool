"use client";

/**
 * Navigate to a sibling Skilizee tool, carrying a 60-second signed token
 * (`?sso_token=`) instead of credentials. If a token cannot be issued — or the
 * sibling does not accept it yet — the user simply signs in there.
 */
export async function openSiblingApp(baseUrl) {
  try {
    const res = await fetch("/api/auth/sso");
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.token) {
      const target = new URL(baseUrl);
      target.searchParams.set("sso_token", data.token);
      window.location.href = target.toString();
      return;
    }
  } catch (err) {
    console.warn("SSO token unavailable, opening without it:", err.message);
  }
  window.location.href = baseUrl;
}
