import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { listPublicAccounts } from "@/lib/meta/account-store";
import { getTokenData } from "@/lib/meta/meta-auth";

export const dynamic = "force-dynamic";

/**
 * GET /api/accounts — Returns all configured accounts (built-in + Firestore
 * dynamic accounts), filtered by the signed-in user's `allowedAccounts` when set.
 */
export async function GET(req) {
  const auth = requireSession(req, { anyUser: true });
  if (auth.response) return auth.response;

  try {
    const allowed = auth.session.isAdmin ? null : auth.session.allowedAccounts;
    const accounts = await listPublicAccounts({ allowedAccounts: allowed });
    const hydrated = await Promise.all(
      accounts.map(async (acc) => {
        const tok = await getTokenData(acc.id).catch(() => null);
        if (tok?.igUsername && tok.igUsername !== acc.defaultUsername) {
          return { ...acc, defaultUsername: tok.igUsername };
        }
        return acc;
      })
    );
    return NextResponse.json({ ok: true, accounts: hydrated });
  } catch (error) {
    console.error("[Accounts API] GET error:", error);
    return NextResponse.json({ ok: false, error: "Failed to load accounts" }, { status: 500 });
  }
}
