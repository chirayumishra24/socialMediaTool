/**
 * GET /api/meta/insights/deep
 *
 * Fetch full deep insights: account-level metrics, audience demographics,
 * posts with per-post insights, and the optimal posting heatmap.
 *
 * Query params:
 *   period = "day" | "week" | "days_28" (default "days_28")
 *   postsLimit = number (default 50, max 50)
 */

import { NextResponse } from "next/server";
import {
  fetchAccountInsights,
  fetchAudienceDemographics,
  fetchAllPostsWithDeepInsights,
  buildOptimalPostingHeatmap,
} from "@/lib/meta/deep-insights";
import {
  saveAnalyticsSnapshot,
  getRecentSnapshots,
  computeTrends,
  buildSnapshotFromInsights,
} from "@/lib/meta/analytics-store";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  DEEP_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";

export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const period = searchParams.get("period") || "days_28";
    const postsLimit = Math.min(Number(searchParams.get("postsLimit")) || 50, 50);
    const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const auth = requireSession(request, { scope: "instagram_analytics", accountId });
    if (auth.response) return auth.response;

    const cacheKey = `deep_${period}_${postsLimit}`;
    if (!forceRefresh) {
      const cached = await getCachedMetaResponse(accountId, cacheKey, { ttlMs: DEEP_CACHE_TTL_MS });
      if (cached?.data) {
        return NextResponse.json({
          ...cached.data,
          cached: true,
          meta: { ...cached.data.meta, cachedAt: cached.fetchedAt },
        });
      }
    }

    // Fetch everything in parallel
    const [accountInsights, demographics, postsWithInsights] = await Promise.all([
      fetchAccountInsights(period, accountId).catch((err) => {
        console.warn("[Deep Insights API] Account insights:", err.message);
        return {};
      }),
      fetchAudienceDemographics(accountId).catch((err) => {
        console.warn("[Deep Insights API] Demographics:", err.message);
        return { available: false };
      }),
      fetchAllPostsWithDeepInsights(postsLimit, accountId).catch((err) => {
        console.warn("[Deep Insights API] Posts insights:", err.message);
        return [];
      }),
    ]);

    // Build heatmap
    const heatmap = buildOptimalPostingHeatmap(demographics?.onlineFollowers || {});

    // Build and save snapshot
    const snapshot = buildSnapshotFromInsights(accountInsights, postsWithInsights, demographics);
    const storageWarnings = [];
    await saveAnalyticsSnapshot(snapshot, accountId).catch((err) => {
      console.error(`[Deep Insights API] [${accountId}] Firestore save failed:`, err.message);
      storageWarnings.push(`snapshot not saved: ${err.message}`);
    });

    // Compute trends
    const recentSnapshots = await getRecentSnapshots(4, accountId).catch((err) => {
      console.error(`[Deep Insights API] [${accountId}] Firestore read failed:`, err.message);
      storageWarnings.push(`trend history unavailable: ${err.message}`);
      return [];
    });
    const trends = computeTrends(recentSnapshots);

    const payload = {
      ok: true,
      accountId,
      accountInsights,
      demographics: demographics?.available ? demographics : null,
      posts: postsWithInsights,
      heatmap,
      snapshot,
      trends,
      meta: {
        period,
        postsAnalyzed: postsWithInsights.length,
        snapshotsAvailable: recentSnapshots.length,
        storageWarnings,
        fetchedAt: new Date().toISOString(),
      },
    };

    if (postsWithInsights.length > 0 || Object.keys(accountInsights).length > 0) {
      await setCachedMetaResponse(accountId, cacheKey, payload);
    }

    return NextResponse.json({ ...payload, cached: false });
  } catch (err) {
    console.error("[Deep Insights API] Error:", err);
    return NextResponse.json(
      { ok: false, error: err.message },
      { status: err.metaTokenExpired ? 401 : 500 }
    );
  }
}
