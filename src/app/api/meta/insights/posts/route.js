import { NextResponse } from "next/server";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import { fetchAllPostsWithDeepInsights } from "@/lib/meta/deep-insights";
import { classifyMetaError } from "@/lib/meta/meta-errors";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  DEEP_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Shared with the Sheet sync (/api/sheets/weekly-report), so the hourly sync
// usually leaves a fresh copy and the dashboard costs no extra Meta calls.
const CACHE_KEY = "deep_posts";
const hasMeasured = (posts) => Array.isArray(posts) && posts.some((p) => p?.measured);

/**
 * GET /api/meta/insights/posts?accountId=…&refresh=true
 *
 * Per-post views, reach, saves and shares for the account's own 50 most recent
 * posts (one insights call per post, cached 15 minutes). `measured` values are
 * null where Meta returned nothing.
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
      // Copies saved before per-post `measured` values existed are refetched.
      if (hasMeasured(cached?.data)) {
        return NextResponse.json({ ok: true, accountId, posts: cached.data, cached: true, fetchedAt: cached.fetchedAt });
      }
    }

    const posts = await fetchAllPostsWithDeepInsights(50, accountId);
    if (posts.length) await setCachedMetaResponse(accountId, CACHE_KEY, posts);
    return NextResponse.json({ ok: true, accountId, posts, cached: false });
  } catch (error) {
    const issue = classifyMetaError(error);
    if (accountId) {
      const stale = await getCachedMetaResponse(accountId, CACHE_KEY, { allowStale: true }).catch(() => null);
      if (hasMeasured(stale?.data)) {
        return NextResponse.json({ ok: true, accountId, posts: stale.data, cached: true, stale: true, staleReason: issue.message });
      }
    }
    return NextResponse.json({ ok: false, error: issue.message, fix: issue.fix || null }, { status: 500 });
  }
}
