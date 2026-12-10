import { NextResponse } from "next/server";
import { safeEqual, canAccessAccount } from "@/lib/auth/core";
import { requireSession } from "@/lib/auth/session";
import { listPublicAccounts, ensureAccountsLoaded } from "@/lib/meta/account-store";
import { getAccountById } from "@/lib/accounts";
import {
  fetchDashboardOverview,
  fetchAllPostsWithDeepInsights,
} from "@/lib/meta/deep-insights";
import { fetchYouTubeChannelAnalytics } from "@/lib/youtube-analytics";
import { fetchYouTubeAnalyticsV2 } from "@/lib/youtube/youtube-analytics-v2";
import { getYouTubeTokenData } from "@/lib/youtube/youtube-auth";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  DEEP_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";
import { buildWeeklySheetReport } from "@/lib/weekly-sheet-report";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function extractBearerOrQuerySecret(req, searchParams) {
  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.replace(/^Bearer\s+/i, "").trim();
  return bearer || String(searchParams.get("secret") || "").trim();
}

async function fetchAccountDataForWeeklySheet(account, forceRefresh) {
  const accountId = account.id;

  const loadCachedOrFresh = async (cacheKey, loader) => {
    if (!forceRefresh) {
      const cached = await getCachedMetaResponse(accountId, cacheKey, { ttlMs: DEEP_CACHE_TTL_MS });
      if (cached?.data) return cached.data;
    }
    const fresh = await loader().catch(() => null);
    if (fresh) await setCachedMetaResponse(accountId, cacheKey, fresh).catch(() => {});
    return fresh;
  };

  const igOverviewPromise = loadCachedOrFresh("overview", () => fetchDashboardOverview(accountId));
  const igPostsPromise = loadCachedOrFresh("deep_posts", () => fetchAllPostsWithDeepInsights(50, accountId));

  const ytPromise = (async () => {
    const oauthToken = await getYouTubeTokenData(accountId).catch(() => null);
    const ytTarget = account.youtubeChannel || oauthToken?.channelId || "";
    if (!ytTarget) return null;

    const ytCacheKey = `yt_v2_${ytTarget.toLowerCase()}`;
    return loadCachedOrFresh(ytCacheKey, async () => {
      const [v3, v2] = await Promise.all([
        fetchYouTubeChannelAnalytics(ytTarget).catch(() => null),
        oauthToken?.refreshToken
          ? fetchYouTubeAnalyticsV2(accountId).catch(() => ({ connected: false }))
          : Promise.resolve({ connected: false }),
      ]);
      return v3 ? { ...v3, v2 } : null;
    });
  })();

  const [igOverview, igPosts, ytPayload] = await Promise.all([
    igOverviewPromise,
    igPostsPromise,
    ytPromise,
  ]);

  return {
    igOverview,
    igPosts: Array.isArray(igPosts) ? igPosts : [],
    ytV3: ytPayload || null,
    ytV2: ytPayload?.v2 || null,
  };
}

/**
 * GET /api/sheets/weekly-report?accountId=skillizee|all&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&keyword=podcast
 *
 * Returns the 9 measured weekly KPI rows formatted for Google Sheets Apps Script sync.
 * Auth: either `Authorization: Bearer <CRON_SECRET>` (for Google Apps Script) or an
 * authenticated browser session with analytics/targets access.
 */
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const cronSecret = process.env.CRON_SECRET || "";
  const presentedSecret = extractBearerOrQuerySecret(req, searchParams);
  const isCronAuthorized = Boolean(cronSecret && presentedSecret && safeEqual(presentedSecret, cronSecret));

  let session = null;
  if (!isCronAuthorized) {
    const auth = requireSession(req, { scope: "targets" });
    if (auth.response) {
      if (presentedSecret) {
        return NextResponse.json({ ok: false, error: "Invalid Apps Script secret" }, { status: 401 });
      }
      return auth.response;
    }
    session = auth.session;
  }

  try {
    await ensureAccountsLoaded();
    const allAccounts = await listPublicAccounts();
    const rawAccountId = String(searchParams.get("accountId") || "all").trim();
    const startDate = searchParams.get("startDate") || undefined;
    const endDate = searchParams.get("endDate") || undefined;
    const podcastKeyword = String(searchParams.get("keyword") || "podcast").trim() || "podcast";
    const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";

    let targetAccounts = allAccounts;
    if (rawAccountId && rawAccountId.toLowerCase() !== "all") {
      const matched = allAccounts.find((a) => a.id === rawAccountId);
      if (!matched) {
        return NextResponse.json({ ok: false, error: `Unknown accountId "${rawAccountId}"` }, { status: 400 });
      }
      targetAccounts = [matched];
    }

    if (session) {
      targetAccounts = targetAccounts.filter((acc) => canAccessAccount(session, acc.id));
    }

    const reports = await Promise.all(
      targetAccounts.map(async (acc) => {
        const accountObj = getAccountById(acc.id);
        const data = await fetchAccountDataForWeeklySheet(accountObj, forceRefresh);
        return buildWeeklySheetReport({
          account: accountObj,
          ...data,
          startDate,
          endDate,
          podcastKeyword,
        });
      })
    );

    if (reports.length === 1 && rawAccountId.toLowerCase() !== "all") {
      return NextResponse.json({
        ok: true,
        ...reports[0],
        accounts: reports,
      });
    }

    return NextResponse.json({
      ok: true,
      count: reports.length,
      accounts: reports,
    });
  } catch (error) {
    console.error("[Sheets Weekly Report API] Error:", error);
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to generate weekly report" },
      { status: 500 }
    );
  }
}
