import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/auth/core";
import { listPublicAccounts, ensureAccountsLoaded } from "@/lib/meta/account-store";
import { buildAccountDigest } from "@/lib/meta/digest";
import { buildDigestSheets } from "@/lib/meta/digest-rules";
import { buildXlsx } from "@/lib/export/xlsx-writer";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 };

/**
 * GET /api/cron/digest?workbook=1
 *
 * Alerts (token expiring/expired, failed daily snapshot, refused metrics,
 * follower drop, over/under-performing posts) and a weekly summary per
 * account, for the Sheet's Apps Script to email. `workbook=1` adds the
 * summary as a base64 .xlsx for the weekly email attachment.
 *
 * Auth: `Authorization: Bearer <CRON_SECRET>`. Read-only.
 */
export async function GET(req) {
  const secret = process.env.CRON_SECRET || "";
  if (!secret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  const presented = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!presented || !safeEqual(presented, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const now = new Date();
    await ensureAccountsLoaded();
    const accounts = await listPublicAccounts();

    const alerts = [];
    const summaries = [];
    // One account at a time to keep Meta calls spread out.
    for (const account of accounts) {
      const digest = await buildAccountDigest(account, now);
      alerts.push(...digest.alerts);
      summaries.push(digest.summary);
    }
    alerts.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));

    const body = { ok: true, generatedAt: now.toISOString(), alerts, summaries };
    if (searchParams.get("workbook") === "1") {
      body.workbookBase64 = Buffer.from(buildXlsx(buildDigestSheets(summaries, alerts))).toString("base64");
    }
    return NextResponse.json(body);
  } catch (error) {
    console.error("[Digest] Error:", error);
    return NextResponse.json({ ok: false, error: error.message || "Digest failed" }, { status: 500 });
  }
}
