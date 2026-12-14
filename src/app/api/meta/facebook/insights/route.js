import { NextResponse } from "next/server";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import { fetchFacebookPageOverview } from "@/lib/meta/facebook";
import { classifyMetaError } from "@/lib/meta/meta-errors";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  DEEP_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const CACHE_KEY = "fb_overview";

/**
 * GET /api/meta/facebook/insights?accountId=…&refresh=true
 *
 * Facebook Page profile, 7/28-day page metrics (with Meta's reason for any
 * metric it refuses) and recent post engagement. Cached 15 minutes; a stale
 * copy is served if Meta fails.
 */
export async function GET(request) {
  let accountId = null;
  try {
    const { searchParams } = new URL(request.url);
    const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";
    accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const auth = requireSession(request, { scope: "instagram_analytics", accountId });
    if (auth.response) return auth.response;

    if (!forceRefresh) {
      const cached = await getCachedMetaResponse(accountId, CACHE_KEY, { ttlMs: DEEP_CACHE_TTL_MS });
      if (cached?.data) return NextResponse.json({ ok: true, accountId, ...cached.data, cached: true });
    }

    const overview = await fetchFacebookPageOverview(accountId);
    await setCachedMetaResponse(accountId, CACHE_KEY, overview);
    return NextResponse.json({ ok: true, accountId, ...overview, cached: false });
  } catch (error) {
    const issue = classifyMetaError(error);
    if (accountId) {
      const stale = await getCachedMetaResponse(accountId, CACHE_KEY, { allowStale: true }).catch(() => null);
      if (stale?.data) {
        return NextResponse.json({ ok: true, accountId, ...stale.data, cached: true, stale: true, staleReason: issue.message });
      }
    }
    console.error("[Facebook Insights API]", error.message);
    return NextResponse.json({ ok: false, error: issue.message, fix: issue.fix || null }, { status: 500 });
  }
}
