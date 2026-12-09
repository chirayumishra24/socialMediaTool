import { NextResponse } from "next/server";
import { getUnifiedMetrics } from "@/lib/meta/unified-metrics";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  INSIGHTS_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * GET /api/meta/insights — Unified cross-platform metrics.
 * Query: ?period=day|week|days_28 (default: week)
 */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const period = searchParams.get("period") || "week";
    const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const auth = requireSession(req, { scope: "instagram_analytics", accountId });
    if (auth.response) return auth.response;

    const validPeriods = ["day", "week", "days_28"];
    if (!validPeriods.includes(period)) {
      return NextResponse.json(
        { ok: false, error: `Invalid period. Use: ${validPeriods.join(", ")}` },
        { status: 400 }
      );
    }

    if (!forceRefresh) {
      const cached = await getCachedMetaResponse(accountId, `insights_${period}`, {
        ttlMs: INSIGHTS_CACHE_TTL_MS,
      });
      if (cached?.data) {
        return NextResponse.json({
          ok: true,
          period,
          ...cached.data,
          cached: true,
          fetchedAt: cached.fetchedAt,
        });
      }
    }

    const metrics = await getUnifiedMetrics(period, accountId);
    if (metrics?.platforms?.length > 0) {
      await setCachedMetaResponse(accountId, `insights_${period}`, metrics);
    }

    return NextResponse.json({
      ok: true,
      period,
      ...metrics,
      cached: false,
    });
  } catch (error) {
    const message = error.message || "Failed to fetch unified metrics";
    console.error("[Unified Insights API]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
