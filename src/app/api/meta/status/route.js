import { NextResponse } from "next/server";
import { getConnectionStatus } from "@/lib/meta/meta-auth";
import { getMetaConfig } from "@/lib/meta/meta-config";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/meta/status — Returns Meta connection status, token health, and connected accounts.
 */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const auth = requireSession(req, { scope: "instagram_analytics", accountId });
    if (auth.response) return auth.response;
    const status = await getConnectionStatus(accountId);
    const { ready } = getMetaConfig(accountId);

    return NextResponse.json({
      ok: true,
      appConfigured: ready,
      ...status,
    });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to check Meta status" },
      { status: 500 }
    );
  }
}
