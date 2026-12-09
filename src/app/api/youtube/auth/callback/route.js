import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/auth/core";
import { ensureAccountsLoaded } from "@/lib/meta/account-store";
import { parseAccountId } from "@/lib/accounts";
import {
  completeYouTubeOAuthFlow,
  parseYouTubeOAuthState,
  YOUTUBE_OAUTH_NONCE_COOKIE,
} from "@/lib/youtube/youtube-auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/youtube/auth/callback — Google OAuth2 callback for YouTube Analytics API v2.
 */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get("code");
  const error = searchParams.get("error");
  const stateParam = searchParams.get("state");

  await ensureAccountsLoaded();
  const { accountId: rawAccountId, nonce: presentedNonce, origin } = parseYouTubeOAuthState(stateParam);
  const accountId = parseAccountId(rawAccountId);

  const baseUrl = (origin || process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/$/, "");
  const acct = accountId ? `&account=${encodeURIComponent(accountId)}` : "";

  const redirect = (query) => {
    const res = NextResponse.redirect(`${baseUrl}?${query}`);
    res.cookies.set(YOUTUBE_OAUTH_NONCE_COOKIE, "", { path: "/api/youtube/auth", maxAge: 0 });
    return res;
  };
  const fail = (message) =>
    redirect(`youtube_auth=error${acct}&message=${encodeURIComponent(message)}`);

  if (!accountId) {
    return fail("Connection request did not specify a valid brand account.");
  }

  if (error) {
    return fail(error === "access_denied" ? "Google authorization was cancelled." : error);
  }

  if (!code) {
    return fail("No authorization code received from Google.");
  }

  const expectedNonce = req.cookies.get(YOUTUBE_OAUTH_NONCE_COOKIE)?.value;
  if (!expectedNonce || !presentedNonce || !safeEqual(expectedNonce, presentedNonce)) {
    return fail("OAuth state expired or did not match this browser. Please click Connect YouTube Studio again.");
  }

  try {
    const tokenData = await completeYouTubeOAuthFlow(code, accountId, origin);
    const ch = tokenData.channelTitle ? `&yt_channel=${encodeURIComponent(tokenData.channelTitle)}` : "";
    return redirect(`youtube_auth=success${acct}${ch}`);
  } catch (err) {
    console.error(`[YouTube Auth Callback] [${accountId}] Error:`, err.message);
    return fail(err.message || "Failed to connect YouTube channel");
  }
}
