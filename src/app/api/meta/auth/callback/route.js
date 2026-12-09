import { NextResponse } from "next/server";
import { completeOAuthFlow } from "@/lib/meta/meta-auth";
import { parseOAuthState, parseOAuthNonce, OAUTH_NONCE_COOKIE } from "@/lib/meta/meta-config";
import { safeEqual } from "@/lib/auth/core";
import { ensureAccountsLoaded } from "@/lib/meta/account-store";

export const dynamic = "force-dynamic";

/**
 * GET /api/meta/auth/callback — OAuth redirect callback from Meta.
 * Meta redirects here with ?code=...&state=...
 *
 * Both accounts share this callback URL, so the account being connected is
 * recovered from `state` (set by getOAuthLoginUrl). Without this the token
 * would always be stored under the default account and overwrite it.
 *
 * The state's nonce must match the httpOnly cookie set by GET /api/meta/auth
 * in this browser; otherwise the code is not exchanged (login CSRF).
 */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const errorDescription = searchParams.get("error_description");
  const errorReason = searchParams.get("error_reason");
  const state = searchParams.get("state");
  await ensureAccountsLoaded();
  const accountId = parseOAuthState(state);

  // Determine the dashboard URL to redirect back to
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
  const acct = accountId ? `&account=${encodeURIComponent(accountId)}` : "";

  const redirect = (query) => {
    const res = NextResponse.redirect(`${baseUrl}?${query}`);
    res.cookies.set(OAUTH_NONCE_COOKIE, "", { path: "/api/meta/auth", maxAge: 0 });
    return res;
  };
  const fail = (message) =>
    redirect(`meta_auth=error${acct}&message=${encodeURIComponent(message)}`);

  if (!accountId) {
    return fail("Connection request did not name a known account. Start again from Meta Channel Setup.");
  }

  // User denied permission
  if (error) {
    return fail(errorDescription || errorReason || "Permission denied");
  }

  if (!code) {
    return fail("No authorization code received");
  }

  const expectedNonce = req.cookies.get(OAUTH_NONCE_COOKIE)?.value;
  const presentedNonce = parseOAuthNonce(state);
  if (!expectedNonce || !presentedNonce || !safeEqual(expectedNonce, presentedNonce)) {
    console.warn(`[Meta Auth Callback] [${accountId}] Rejected: OAuth state nonce mismatch`);
    return fail("This connection link expired or was not started from this browser. Start again from Meta Channel Setup.");
  }

  try {
    const tokenData = await completeOAuthFlow(code, accountId);

    const igUser = tokenData.igUsername ? `&ig_user=${encodeURIComponent(tokenData.igUsername)}` : "";
    const fbPage = tokenData.fbPageName ? `&fb_page=${encodeURIComponent(tokenData.fbPageName)}` : "";

    return redirect(`meta_auth=success${acct}${igUser}${fbPage}`);
  } catch (err) {
    console.error(`[Meta Auth Callback] [${accountId}] Error:`, err.message);
    return fail(err.message);
  }
}
