import { NextResponse } from "next/server";
import { getOAuthLoginUrl, OAUTH_NONCE_COOKIE } from "@/lib/meta/meta-config";
import { completeOAuthFlow, deleteTokenData } from "@/lib/meta/meta-auth";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import crypto from "node:crypto";

export const dynamic = "force-dynamic";

/**
 * GET /api/meta/auth — Returns the OAuth login URL for Meta.
 *
 * A random nonce goes into `state` and into an httpOnly cookie; the callback
 * only accepts a code whose state nonce matches this browser's cookie, so a
 * third party cannot plant their own Meta account's token.
 */
export async function GET(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const nonce = crypto.randomBytes(16).toString("hex");
    const loginUrl = getOAuthLoginUrl(nonce, accountId);

    const res = NextResponse.json({ ok: true, loginUrl });
    res.cookies.set(OAUTH_NONCE_COOKIE, nonce, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax", // sent on Meta's top-level redirect back to the callback
      path: "/api/meta/auth",
      maxAge: 10 * 60,
    });
    return res;
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to generate OAuth URL" },
      { status: 500 }
    );
  }
}

/**
 * POST /api/meta/auth — Exchanges authorization code for access token.
 * Body: { code: string }
 */
export async function POST(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    const { code, accountId } = await req.json().catch(() => ({}));
    const acctId = await resolveServerAccountId(accountId);
    if (!acctId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }

    if (!code || typeof code !== "string") {
      return NextResponse.json(
        { ok: false, error: "Authorization code is required" },
        { status: 400 }
      );
    }

    const tokenData = await completeOAuthFlow(code, acctId);

    return NextResponse.json({
      ok: true,
      connected: true,
      facebook: tokenData.fbPageName
        ? { pageId: tokenData.fbPageId, pageName: tokenData.fbPageName }
        : null,
      instagram: tokenData.igUsername
        ? { accountId: tokenData.igAccountId, username: tokenData.igUsername }
        : null,
      expiresAt: tokenData.expiresAt,
    });
  } catch (error) {
    const message = error.message || "OAuth flow failed";
    console.error("[Meta Auth API] POST error:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/meta/auth — Disconnects Meta account (removes stored tokens).
 */
export async function DELETE(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    await deleteTokenData(accountId);
    return NextResponse.json({ ok: true, message: "Meta account disconnected" });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to disconnect" },
      { status: 500 }
    );
  }
}
