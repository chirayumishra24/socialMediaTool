import { NextResponse } from "next/server";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import { captureLiveStories } from "@/lib/meta/stories";
import { getStorySnapshots } from "@/lib/meta/analytics-store";
import { filterStoriesByDate, summarizeStories } from "@/lib/meta/stories-utils";
import { isValidDateRange } from "@/lib/week-filter";
import { classifyMetaError } from "@/lib/meta/meta-errors";
import { getCachedMetaResponse, setCachedMetaResponse } from "@/lib/meta/response-cache";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Re-capture live stories at most this often from the dashboard.
const CAPTURE_TTL_MS = 15 * 60 * 1000;
const DAY_MS = 86_400_000;

/**
 * GET /api/meta/insights/stories?accountId=…&startDate=…&endDate=…&refresh=true
 *
 * Saves the account's live stories (Meta keeps them 24 hours), then returns
 * every saved story published in the window (default: last 28 days) with a
 * summary. Stories that expired before the tool first saw them are absent.
 */
export async function GET(request) {
  try {
    const { searchParams } = new URL(request.url);
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const auth = requireSession(request, { scope: "instagram_analytics", accountId });
    if (auth.response) return auth.response;

    const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";
    const rawStart = searchParams.get("startDate");
    const rawEnd = searchParams.get("endDate");
    const hasRange = isValidDateRange(rawStart, rawEnd);
    const startDate = hasRange ? rawStart : new Date(Date.now() - 28 * DAY_MS).toISOString().slice(0, 10);
    const endDate = hasRange ? rawEnd : new Date().toISOString().slice(0, 10);

    // Capture live stories (best effort — saved stories are still returned if Meta fails).
    let capture = null;
    let captureError = null;
    const recent = forceRefresh ? null : await getCachedMetaResponse(accountId, "stories_capture", { ttlMs: CAPTURE_TTL_MS }).catch(() => null);
    if (recent?.data) {
      capture = recent.data;
    } else {
      try {
        capture = await captureLiveStories(accountId);
        await setCachedMetaResponse(accountId, "stories_capture", capture).catch(() => {});
      } catch (err) {
        captureError = classifyMetaError(err);
      }
    }

    const stored = await getStorySnapshots(accountId, startDate);
    const stories = filterStoriesByDate(stored, startDate, endDate);

    return NextResponse.json({
      ok: true,
      accountId,
      window: { startDate, endDate, selectedWeek: hasRange },
      stories,
      summary: summarizeStories(stories),
      capture,
      captureError: captureError ? { message: captureError.message, fix: captureError.fix || null } : null,
    });
  } catch (error) {
    console.error("[Stories API]", error.message);
    return NextResponse.json({ ok: false, error: error.message || "Failed to load stories" }, { status: 500 });
  }
}
