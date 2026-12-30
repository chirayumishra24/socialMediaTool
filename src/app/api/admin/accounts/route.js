import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { getUserByEmail } from "@/lib/db";
import {
  listPublicAccounts,
  saveDynamicAccount,
  deleteDynamicAccount,
  resolveServerAccountId,
} from "@/lib/meta/account-store";
import {
  getConnectionStatus,
  saveDirectMetaCredentials,
  deleteTokenData,
} from "@/lib/meta/meta-auth";

export const dynamic = "force-dynamic";

async function requireAdmin(req) {
  const auth = requireSession(req, { admin: true });
  if (auth.response) return auth;

  const me = await getUserByEmail(auth.session.sub);
  if (!me?.isAdmin) {
    return { response: NextResponse.json({ ok: false, error: "Admin access required" }, { status: 403 }) };
  }
  return { session: auth.session };
}

export async function GET(req) {
  const auth = await requireAdmin(req);
  if (auth.response) return auth.response;

  try {
    const accounts = await listPublicAccounts({ force: true });
    const withStatus = await Promise.all(
      accounts.map(async (acc) => {
        const meta = await getConnectionStatus(acc.id).catch((err) => ({
          connected: false,
          error: err.message,
        }));
        return {
          ...acc,
          metaStatus: {
            connected: Boolean(meta.connected),
            tokenHealth: meta.tokenHealth || null,
            daysUntilExpiry: meta.daysUntilExpiry ?? null,
            tokenNeverExpires: Boolean(meta.tokenNeverExpires),
            expiryUnknown: Boolean(meta.expiryUnknown),
            igUsername: meta.instagram?.username || acc.defaultUsername || "",
            igAccountId: meta.instagram?.accountId || "",
            fbPageName: meta.facebook?.pageName || "",
            fbPageId: meta.facebook?.pageId || "",
          },
        };
      })
    );
    return NextResponse.json({ ok: true, accounts: withStatus });
  } catch (error) {
    console.error("[Admin Accounts] GET error:", error);
    return NextResponse.json({ ok: false, error: "Failed to load accounts" }, { status: 500 });
  }
}

/**
 * POST /api/admin/accounts
 * Create or update a brand account dynamically, and optionally connect its
 * Meta credentials directly (accessToken + igAccountId / fbPageId).
 */
export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.response) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const {
      id,
      name,
      shortName,
      accentColor,
      defaultUsername,
      youtubeChannel,
      brand,
      ccisInstagramTargets,
      metaAppId,
      metaAppSecret,
      accessToken,
      igAccountId,
      fbPageId,
    } = body;

    if (!id || !name) {
      return NextResponse.json({ ok: false, error: "Account ID and Name are required" }, { status: 400 });
    }

    let saved = await saveDynamicAccount({
      id,
      name,
      shortName,
      accentColor,
      defaultUsername,
      youtubeChannel,
      brand,
      ccisInstagramTargets,
      metaAppId,
      metaAppSecret,
    });

    let metaResult = null;
    if (accessToken && (igAccountId || fbPageId)) {
      const tokenData = await saveDirectMetaCredentials(saved.id, {
        accessToken,
        igAccountId,
        fbPageId,
      });
      metaResult = {
        connected: true,
        igUsername: tokenData.igUsername,
        igAccountId: tokenData.igAccountId,
        fbPageName: tokenData.fbPageName,
      };
      if (tokenData.igUsername && saved.defaultUsername !== tokenData.igUsername) {
        saved = await saveDynamicAccount({
          ...saved,
          defaultUsername: tokenData.igUsername,
        });
      }
    }

    return NextResponse.json({ ok: true, account: saved, meta: metaResult });
  } catch (error) {
    console.error("[Admin Accounts] POST error:", error);
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to save account" },
      { status: 400 }
    );
  }
}

export async function DELETE(req) {
  const auth = await requireAdmin(req);
  if (auth.response) return auth.response;

  try {
    const rawId = new URL(req.url).searchParams.get("id");
    const id = await resolveServerAccountId(rawId);
    if (!id) {
      return NextResponse.json({ ok: false, error: "Account not found" }, { status: 404 });
    }
    await deleteDynamicAccount(id);
    await deleteTokenData(id).catch(() => {});
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[Admin Accounts] DELETE error:", error);
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to delete account" },
      { status: 400 }
    );
  }
}
