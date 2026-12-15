import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/auth/core";
import { listPublicAccounts, ensureAccountsLoaded } from "@/lib/meta/account-store";
import { captureLiveStories } from "@/lib/meta/stories";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/cron/stories-snapshot
 *
 * Saves every account's live Instagram stories with their latest insights.
 * Meta keeps a story for 24 hours only, so the Sheet's hourly sync calls this
 * to catch each story while it is live. Read-only against Meta.
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>`.
 */
export async function POST(req) {
  const secret = process.env.CRON_SECRET || "";
  if (!secret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  const presented = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!presented || !safeEqual(presented, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    await ensureAccountsLoaded();
    const accounts = await listPublicAccounts();
    const results = [];
    for (const acc of accounts) {
      const result = await captureLiveStories(acc.id).catch((err) => ({ saved: 0, error: err.message }));
      results.push({ accountId: acc.id, accountName: acc.name, ...result });
    }
    return NextResponse.json({ ok: true, capturedAt: new Date().toISOString(), results });
  } catch (error) {
    console.error("[Stories Snapshot] Error:", error);
    return NextResponse.json({ ok: false, error: error.message || "Stories snapshot failed" }, { status: 500 });
  }
}
