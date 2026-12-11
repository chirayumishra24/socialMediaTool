import { NextResponse } from "next/server";
import { getUserByEmail } from "@/lib/db";
import { toPublicUser, canIssueSsoTokenForTarget } from "@/lib/auth/core";
import { requireSession, setSessionCookie, issueSsoToken, verifySsoToken } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/sso?target=linkedin|podcast — issue a 60-second token for hopping
 * to a sibling tool, strictly enforcing the caller's role in the user store.
 * Format: docs/sso-token.md.
 */
export async function GET(req) {
  const auth = requireSession(req, { anyUser: true });
  if (auth.response) return auth.response;

  const { searchParams } = new URL(req.url);
  const target = String(searchParams.get("target") || "").trim();
  const dbUser = await getUserByEmail(auth.session.sub).catch(() => null);
  const effectiveUser = dbUser ? toPublicUser(dbUser) : auth.session;

  if (!canIssueSsoTokenForTarget(effectiveUser, target)) {
    return NextResponse.json(
      { ok: false, error: `You do not have access to the ${target || "requested"} tool.` },
      { status: 403 }
    );
  }

  try {
    return NextResponse.json({ ok: true, token: issueSsoToken(auth.session.sub) });
  } catch (error) {
    // SSO_SECRET missing in production — the client falls back to a plain link.
    return NextResponse.json({ ok: false, error: error.message }, { status: 503 });
  }
}

/**
 * POST /api/auth/sso — exchange a token from a sibling tool for a session.
 * Body: { token: string }
 */
export async function POST(req) {
  try {
    const { token } = await req.json().catch(() => ({}));
    const email = verifySsoToken(token);
    if (!email) {
      return NextResponse.json({ ok: false, error: "Invalid or expired sign-in link" }, { status: 401 });
    }

    const user = toPublicUser(await getUserByEmail(email));
    if (!user) {
      return NextResponse.json({ ok: false, error: "Account not found" }, { status: 401 });
    }

    return setSessionCookie(NextResponse.json({ ok: true, user }), user);
  } catch (error) {
    console.error("[Auth SSO] error:", error.message);
    return NextResponse.json({ ok: false, error: error.message }, { status: 503 });
  }
}
