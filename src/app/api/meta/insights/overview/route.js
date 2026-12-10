import { NextResponse } from "next/server";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import { fetchDashboardOverview } from "@/lib/meta/deep-insights";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  DEEP_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * GET /api/meta/insights/overview?accountId=...
 *
 * Returns measured weekly (7d) and monthly (28d) follower count, follower
 * growth trajectory, views, reach, profile visits, saves/shares, and top
 * audience demographics, cached in Firestore + memory for 15 minutes.
 */
export async function GET(request) {
  let resolvedAccountId = null;
  try {
    const { searchParams } = new URL(request.url);
    const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const auth = requireSession(request, { scope: "instagram_analytics", accountId });
    if (auth.response) return auth.response;
    resolvedAccountId = accountId;

    const cacheKey = "overview";
    if (!forceRefresh) {
      const cached = await getCachedMetaResponse(accountId, cacheKey, { ttlMs: DEEP_CACHE_TTL_MS });
      if (cached?.data) {
        return NextResponse.json({
          ok: true,
          accountId,
          ...cached.data,
          cached: true,
          fetchedAt: cached.fetchedAt,
        });
      }
    }

    const overview = await fetchDashboardOverview(accountId);
    await setCachedMetaResponse(accountId, cacheKey, overview);

    return NextResponse.json({
      ok: true,
      accountId,
      ...overview,
      cached: false,
    });
  } catch (err) {
    const message = err?.message || "Failed to load Meta overview insights";
    const isConfigOrAuth =
      err?.metaTokenExpired ||
      message.includes("Missing Meta configuration") ||
      message.includes("No valid Meta access token") ||
      message.includes("No Instagram account");

    if (isConfigOrAuth) {
      return NextResponse.json({
        ok: true,
        connected: false,
        reason: message,
      });
    }

    if (resolvedAccountId) {
      const stale = await getCachedMetaResponse(resolvedAccountId, "overview", { allowStale: true }).catch(() => null);
      if (stale?.data) {
        console.warn(`[Overview Insights API] Serving stale cache for ${resolvedAccountId}: ${message}`);
        return NextResponse.json({
          ok: true,
          accountId: resolvedAccountId,
          ...stale.data,
          cached: true,
          stale: true,
          warning: message,
          fetchedAt: stale.fetchedAt,
        });
      }
    }

    console.error("[Overview Insights API] Error:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
