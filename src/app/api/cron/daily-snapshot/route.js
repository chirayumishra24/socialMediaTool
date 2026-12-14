import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/auth/core";
import { listPublicAccounts, ensureAccountsLoaded } from "@/lib/meta/account-store";
import { getAccountById } from "@/lib/accounts";
import { captureInstagramDay, captureYouTubeDay } from "@/lib/meta/daily-capture";
import { previousUtcDateKey, validateCaptureDate } from "@/lib/meta/history-utils";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * POST /api/cron/daily-snapshot?accountId=all|<id>&date=YYYY-MM-DD
 *
 * Saves one day of measured Instagram metrics and YouTube channel totals per
 * account, building the long-term history Meta does not keep. Driven once a
 * day by the Google Sheet's Apps Script (installDailySnapshotTrigger).
 *
 * `date` defaults to yesterday (UTC); an older day (up to 28 back) can be
 * backfilled for Instagram metrics only.
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>`. Read-only against Meta and
 * YouTube; writes only the history collections.
 */
export async function POST(req) {
  const secret = process.env.CRON_SECRET || "";
  if (!secret) {
    return NextResponse.json(
      { ok: false, error: "CRON_SECRET is not configured" },
      { status: 503 }
    );
  }
  const presented = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!presented || !safeEqual(presented, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const now = new Date();
  const date = String(searchParams.get("date") || previousUtcDateKey(now)).trim();
  const dateError = validateCaptureDate(date, now);
  if (dateError) {
    return NextResponse.json({ ok: false, error: dateError }, { status: 400 });
  }

  try {
    await ensureAccountsLoaded();
    const all = await listPublicAccounts();
    const rawId = String(searchParams.get("accountId") || "all").trim();
    let targets = all;
    if (rawId.toLowerCase() !== "all") {
      targets = all.filter((a) => a.id === rawId);
      if (!targets.length) {
        return NextResponse.json({ ok: false, error: `Unknown accountId "${rawId}"` }, { status: 400 });
      }
    }

    // One account at a time: each account already fans out 6–7 Meta calls.
    const results = [];
    for (const acc of targets) {
      const account = getAccountById(acc.id);
      const [instagram, youtube] = await Promise.all([
        captureInstagramDay(acc.id, date, now).catch((err) => ({ saved: false, reason: err.message })),
        captureYouTubeDay(account, date, now).catch((err) => ({ saved: false, reason: err.message })),
      ]);
      results.push({ accountId: acc.id, accountName: acc.name, instagram, youtube });
    }

    return NextResponse.json({ ok: true, date, results });
  } catch (error) {
    console.error("[Daily Snapshot] Error:", error);
    return NextResponse.json({ ok: false, error: error.message || "Daily snapshot failed" }, { status: 500 });
  }
}
