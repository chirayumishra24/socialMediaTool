import { NextResponse } from "next/server";
import { getUserByEmail } from "@/lib/db";
import { toPublicUser } from "@/lib/auth/core";
import { requireSession, clearSessionCookie, setSessionCookie } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/me — the signed-in user, read fresh from the user store.
 *
 * Re-issues the cookie so role changes made in the admin panel reach the
 * proxy's claims on the next page load; a deleted user is signed out.
 */
export async function GET(req) {
  const auth = requireSession(req, { anyUser: true });
  if (auth.response) return auth.response;

  try {
    const user = toPublicUser(await getUserByEmail(auth.session.sub));
    if (!user) {
      return clearSessionCookie(
        NextResponse.json({ ok: false, error: "Account no longer exists" }, { status: 401 })
      );
    }
    return setSessionCookie(NextResponse.json({ ok: true, user }), user);
  } catch (error) {
    console.error("[Auth me] error:", error);
    return NextResponse.json({ ok: false, error: "Internal server error" }, { status: 500 });
  }
}
