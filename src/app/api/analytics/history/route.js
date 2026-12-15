import { NextResponse } from "next/server";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import { getDailyHistory } from "@/lib/meta/analytics-store";
import { buildHistorySeries } from "@/lib/meta/history-utils";

export const dynamic = "force-dynamic";

const TOTAL_KEYS = {
  instagram: ["followers"],
  youtube: ["subscribers", "totalViews"],
};

/**
 * GET /api/analytics/history?accountId=…&platform=instagram|youtube&days=90
 *
 * Daily history saved by /api/cron/daily-snapshot, oldest first, with
 * day-over-day changes for running totals (null across a missing day).
 */
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const platform = searchParams.get("platform") === "youtube" ? "youtube" : "instagram";
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const auth = requireSession(request, {
      scope: platform === "youtube" ? "youtube_analytics" : "instagram_analytics",
      accountId,
    });
    if (auth.response) return auth.response;

    const days = Math.min(Math.max(Number(searchParams.get("days")) || 90, 1), 365);
    const records = await getDailyHistory(platform, accountId, days);
    // Per-post saves are only for the target report and would bloat the reply.
    const series = buildHistorySeries(records, TOTAL_KEYS[platform]).map((day) => ({ ...day, posts: undefined, boosts: undefined }));

    return NextResponse.json({ ok: true, accountId, platform, days, series });
  } catch (error) {
    console.error("[History API] Error:", error);
    return NextResponse.json({ ok: false, error: error.message || "Failed to load history" }, { status: 500 });
  }
}
