import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { getUserByEmail } from "@/lib/db";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { runConnectionHealthCheck } from "@/lib/meta/connection-health";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

async function requireAdmin(req) {
  const auth = requireSession(req, { admin: true });
  if (auth.response) return auth;

  const me = await getUserByEmail(auth.session.sub);
  if (!me?.isAdmin) {
    return { response: NextResponse.json({ ok: false, error: "Admin access required" }, { status: 403 }) };
  }
  return { session: auth.session };
}

/**
 * GET /api/admin/accounts/health?id=<accountId>
 * Runs the per-account connection check (token, permissions, Instagram, Page
 * link, insights access, YouTube) and returns each result with a fix.
 */
export async function GET(req) {
  const auth = await requireAdmin(req);
  if (auth.response) return auth.response;

  try {
    const accountId = await resolveServerAccountId(new URL(req.url).searchParams.get("id"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const report = await runConnectionHealthCheck(accountId);
    return NextResponse.json({ ok: true, ...report });
  } catch (error) {
    console.error("[Admin Accounts Health] Error:", error);
    return NextResponse.json({ ok: false, error: error.message || "Connection check failed" }, { status: 500 });
  }
}
