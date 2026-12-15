import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { getAccountById } from "@/lib/accounts";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { fetchYouTubeChannelAnalytics } from "@/lib/youtube-analytics";
import { fetchYouTubeAnalyticsV2, fetchYouTubeVideoStats } from "@/lib/youtube/youtube-analytics-v2";
import { getYouTubeTokenData } from "@/lib/youtube/youtube-auth";
import { isValidDateRange } from "@/lib/week-filter";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  DEEP_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";

export const dynamic = "force-dynamic";

/**
 * GET /api/youtube/analytics?accountId=...&channel=...
 * Returns measured YouTube Data API v3 public stats + YouTube Analytics API v2
 * private studio reports (when OAuth 2.0 is connected for the account).
 */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const rawAccountId = searchParams.get("accountId");
  const accountId = await resolveServerAccountId(rawAccountId);
  if (!accountId) {
    return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
  }

  const auth = requireSession(req, { scope: "youtube_analytics", accountId });
  if (auth.response) return auth.response;

  const overrideChannel = String(searchParams.get("channel") || "").trim();
  const account = getAccountById(accountId);
  const oauthToken = await getYouTubeTokenData(accountId).catch(() => null);
  const targetChannel = overrideChannel || account.youtubeChannel || oauthToken?.channelId || "";

  if (!targetChannel) {
    return NextResponse.json({
      ok: true,
      configured: false,
      accountId,
      v2: { connected: false },
      message: `No YouTube channel configured for ${account.name}. Enter a channel @handle, connect YouTube Studio (v2), or configure one in Admin Panel → Accounts.`,
    });
  }

  const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";
  const rawStart = searchParams.get("startDate");
  const rawEnd = searchParams.get("endDate");
  const hasCustomRange = isValidDateRange(rawStart, rawEnd);
  const cacheKey = hasCustomRange
    ? `yt_v2_${targetChannel.toLowerCase()}_${rawStart}_${rawEnd}`
    : `yt_v2_${targetChannel.toLowerCase()}`;

  try {
    if (!forceRefresh) {
      const cached = await getCachedMetaResponse(accountId, cacheKey, { ttlMs: DEEP_CACHE_TTL_MS });
      if (cached?.data) {
        return NextResponse.json({
          ok: true,
          configured: true,
          accountId,
          ...cached.data,
          cached: true,
          fetchedAt: cached.fetchedAt,
        });
      }
    }

    const [analytics, v2] = await Promise.all([
      fetchYouTubeChannelAnalytics(targetChannel),
      oauthToken?.refreshToken
        ? fetchYouTubeAnalyticsV2(
            accountId,
            hasCustomRange ? { startDate: rawStart, endDate: rawEnd } : {}
          ).catch((err) => ({
            connected: true,
            channelId: oauthToken.channelId,
            channelTitle: oauthToken.channelTitle,
            error: err.message,
          }))
        : Promise.resolve({ connected: false }),
    ]);

    // Per-video shares and reach come from Studio, so only for the connected channel's own uploads.
    const ownChannel = Boolean(oauthToken?.refreshToken && analytics?.channel?.id && analytics.channel.id === oauthToken.channelId);
    const videoStats = ownChannel
      ? await fetchYouTubeVideoStats(accountId, analytics.recentVideos).catch((err) => ({ connected: true, byId: {}, error: err.message }))
      : { connected: false, byId: {} };

    const payload = { ...analytics, v2, videoStats };
    await setCachedMetaResponse(accountId, cacheKey, payload);

    return NextResponse.json({
      ok: true,
      configured: true,
      accountId,
      ...payload,
      cached: false,
    });
  } catch (error) {
    console.error("[YouTube Analytics API] Error:", error.message);
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to fetch YouTube analytics" },
      { status: 500 }
    );
  }
}
