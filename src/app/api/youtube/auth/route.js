import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import {
  buildYouTubeOAuthUrl,
  deleteYouTubeTokenData,
  getYouTubeTokenData,
  YOUTUBE_OAUTH_NONCE_COOKIE,
} from "@/lib/youtube/youtube-auth";

export const dynamic = "force-dynamic";

function resolveOriginForRequest(req) {
  try {
    const url = new URL(req.url);
    if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
      return `http://localhost:${url.port || "3000"}`;
    }
  } catch {
    // Fall back to NEXT_PUBLIC_APP_URL
  }
  return process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000";
}

/**
 * GET /api/youtube/auth?accountId=... — Generate Google OAuth URL for YouTube Analytics API v2.
 */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const accountId = await resolveServerAccountId(searchParams.get("accountId"));
  if (!accountId) {
    return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
  }

  const auth = requireSession(req, { scope: "studio", accountId });
  if (auth.response) return auth.response;

  try {
    const statusOnly = searchParams.get("status") === "true";
    if (statusOnly) {
      const tokenData = await getYouTubeTokenData(accountId);
      return NextResponse.json({
        ok: true,
        connected: Boolean(tokenData?.refreshToken),
        channelId: tokenData?.channelId || null,
        channelTitle: tokenData?.channelTitle || null,
        channelHandle: tokenData?.channelHandle || null,
      });
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    const origin = resolveOriginForRequest(req);
    const loginUrl = buildYouTubeOAuthUrl(nonce, accountId, origin);

    const res = NextResponse.json({ ok: true, loginUrl });
    res.cookies.set(YOUTUBE_OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/api/youtube/auth",
      maxAge: 10 * 60,
    });
    return res;
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to generate YouTube OAuth URL" },
      { status: 500 }
    );
  }
}

/**
 * DELETE /api/youtube/auth?accountId=... — Disconnect YouTube OAuth token for an account.
 */
export async function DELETE(req) {
  const { searchParams } = new URL(req.url);
  const accountId = await resolveServerAccountId(searchParams.get("accountId"));
  if (!accountId) {
    return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
  }

  const auth = requireSession(req, { scope: "studio", accountId });
  if (auth.response) return auth.response;

  try {
    await deleteYouTubeTokenData(accountId);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to disconnect YouTube OAuth" },
      { status: 500 }
    );
  }
}
