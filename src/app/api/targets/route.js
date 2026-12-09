import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { canAccessAccount } from "@/lib/auth/core";
import { listPublicAccounts } from "@/lib/meta/account-store";
import {
  fetchTargetSheetRows,
  evaluateTargetProgress,
  getTargetSheetEditUrl,
} from "@/lib/targets-sheet";
import { fetchDashboardOverview } from "@/lib/meta/deep-insights";
import { fetchYouTubeChannelAnalytics } from "@/lib/youtube-analytics";
import { fetchYouTubeAnalyticsV2 } from "@/lib/youtube/youtube-analytics-v2";
import { getYouTubeTokenData } from "@/lib/youtube/youtube-auth";
import {
  getCachedMetaResponse,
  setCachedMetaResponse,
  DEEP_CACHE_TTL_MS,
} from "@/lib/meta/response-cache";

export const dynamic = "force-dynamic";

const SHEET_CACHE_TTL_MS = 10 * 60 * 1000;
const sheetMemCache =
  globalThis.__skzTargetSheetCache ||
  (globalThis.__skzTargetSheetCache = { rows: null, fetchedAt: null, fetchedAtMs: 0, inFlight: null });

async function loadTargetSheetCached(forceRefresh) {
  const now = Date.now();
  if (
    !forceRefresh &&
    sheetMemCache.rows &&
    now - sheetMemCache.fetchedAtMs < SHEET_CACHE_TTL_MS
  ) {
    return { rows: sheetMemCache.rows, fetchedAt: sheetMemCache.fetchedAt };
  }
  if (!forceRefresh && sheetMemCache.inFlight) {
    return sheetMemCache.inFlight;
  }
  sheetMemCache.inFlight = (async () => {
    const rows = await fetchTargetSheetRows();
    const fetchedAt = new Date().toISOString();
    sheetMemCache.rows = rows;
    sheetMemCache.fetchedAt = fetchedAt;
    sheetMemCache.fetchedAtMs = Date.now();
    return { rows, fetchedAt };
  })();
  try {
    return await sheetMemCache.inFlight;
  } finally {
    sheetMemCache.inFlight = null;
  }
}

function matchAccountForBrandKey(brandKey, accounts) {
  const exact = accounts.find((a) => a.id === brandKey);
  if (exact) return exact;
  if (brandKey === "lata-maam") {
    return accounts.find((a) => /lata/i.test(a.id) || /lata/i.test(a.name)) || null;
  }
  return (
    accounts.find(
      (a) => a.id.includes(brandKey) || a.name.toLowerCase().includes(brandKey)
    ) || null
  );
}

function sumRecentYouTubeWindow(v3, days) {
  const videos = Array.isArray(v3?.recentVideos) ? v3.recentVideos : [];
  if (!videos.length) return { views: null, likes: null };
  const cutoff = Date.now() - days * 86400 * 1000;
  let views = 0;
  let likes = 0;
  let hasAny = false;
  for (const v of videos) {
    const ts = v.publishedAt ? Date.parse(v.publishedAt) : NaN;
    if (Number.isFinite(ts) && ts >= cutoff) {
      views += Number(v.views || 0);
      likes += Number(v.likes || 0);
      hasAny = true;
    }
  }
  return hasAny ? { views, likes } : { views: null, likes: null };
}

function sumV2RecentLikes(v2, days) {
  const series = v2?.overview?.dailySeries || [];
  if (!series.length) return null;
  return series.slice(-days).reduce((acc, d) => acc + Number(d.likes || 0), 0);
}

async function getAccountMetricsSnapshot(account, forceRefresh) {
  if (!account) {
    return { connectedMeta: false, connectedYtV3: false, connectedYtV2: false, ig: null, yt: null };
  }

  let igOverview = null;
  if (forceRefresh) {
    igOverview = await fetchDashboardOverview(account.id).catch(() => null);
    if (igOverview) await setCachedMetaResponse(account.id, "overview", igOverview).catch(() => {});
  } else {
    const cached = await getCachedMetaResponse(account.id, "overview", { ttlMs: DEEP_CACHE_TTL_MS });
    if (cached?.data) {
      igOverview = cached.data;
    } else {
      igOverview = await fetchDashboardOverview(account.id).catch(() => null);
      if (igOverview) await setCachedMetaResponse(account.id, "overview", igOverview).catch(() => {});
    }
  }

  const oauthToken = await getYouTubeTokenData(account.id).catch(() => null);
  const ytTarget = account.youtubeChannel || oauthToken?.channelId || "";
  let ytPayload = null;

  if (ytTarget) {
    const ytCacheKey = `yt_v2_${ytTarget.toLowerCase()}`;
    if (!forceRefresh) {
      const cachedYt = await getCachedMetaResponse(account.id, ytCacheKey, { ttlMs: DEEP_CACHE_TTL_MS });
      if (cachedYt?.data) ytPayload = cachedYt.data;
    }
    if (!ytPayload) {
      const [v3, v2] = await Promise.all([
        fetchYouTubeChannelAnalytics(ytTarget).catch(() => null),
        oauthToken?.refreshToken
          ? fetchYouTubeAnalyticsV2(account.id).catch(() => ({ connected: false }))
          : Promise.resolve({ connected: false }),
      ]);
      if (v3) {
        ytPayload = { ...v3, v2 };
        await setCachedMetaResponse(account.id, ytCacheKey, ytPayload).catch(() => {});
      }
    }
  }

  const ytV2 = ytPayload?.v2?.connected ? ytPayload.v2 : null;
  const yt7Recent = sumRecentYouTubeWindow(ytPayload, 7);
  const yt28Recent = sumRecentYouTubeWindow(ytPayload, 28);

  return {
    connectedMeta: Boolean(igOverview?.connected),
    connectedYtV3: Boolean(ytPayload?.channel?.id),
    connectedYtV2: Boolean(ytV2?.overview),
    ig: igOverview?.connected
      ? {
          followers: igOverview.followers ?? null,
          weeklyGrowth: igOverview.followerGrowth?.weeklyGrowth ?? null,
          monthlyGrowth: igOverview.followerGrowth?.monthlyGrowth ?? null,
          weeklyViews: igOverview.windows?.week?.views ?? igOverview.windows?.week?.reach ?? null,
          monthlyViews: igOverview.windows?.month?.views ?? igOverview.windows?.month?.reach ?? null,
          weeklyInteractions: igOverview.windows?.week?.totalInteractions ?? null,
          monthlyInteractions: igOverview.windows?.month?.totalInteractions ?? null,
        }
      : null,
    yt: ytPayload?.channel
      ? {
          subscribers: ytPayload.channel.subscribers ?? null,
          weeklySubs: ytV2?.overview?.weekly?.netSubscribers ?? null,
          monthlySubs: ytV2?.overview?.totals?.netSubscribers ?? null,
          weeklyViews: ytV2?.overview?.weekly?.views ?? yt7Recent.views,
          monthlyViews: ytV2?.overview?.totals?.views ?? yt28Recent.views,
          weeklyLikes: sumV2RecentLikes(ytV2, 7) ?? yt7Recent.likes,
          monthlyLikes: ytV2?.overview?.totals?.likes ?? yt28Recent.likes,
        }
      : null,
  };
}

function resolveActualForRow(row, snapshot) {
  if (!snapshot) return { weekly: null, monthly: null, source: "Pending account setup" };

  if (row.platform === "instagram") {
    if (!snapshot.ig) return { weekly: null, monthly: null, source: "Meta not connected" };
    if (row.metricKey === "followers_growth") {
      return { weekly: snapshot.ig.weeklyGrowth, monthly: snapshot.ig.monthlyGrowth, source: "Meta Follower Growth" };
    }
    if (row.metricKey === "impressions") {
      return { weekly: snapshot.ig.weeklyViews, monthly: snapshot.ig.monthlyViews, source: "Meta Views / Reach" };
    }
    if (row.metricKey === "engagement") {
      return { weekly: snapshot.ig.weeklyInteractions, monthly: snapshot.ig.monthlyInteractions, source: "Meta Interactions" };
    }
  }

  if (row.platform === "youtube") {
    if (!snapshot.yt) return { weekly: null, monthly: null, source: "YouTube not linked" };
    if (row.metricKey === "subscribers") {
      return {
        weekly: snapshot.yt.weeklySubs,
        monthly: snapshot.yt.monthlySubs,
        source: snapshot.connectedYtV2 ? "YouTube Studio v2" : "Needs v2 OAuth for net subs",
      };
    }
    if (row.metricKey === "views") {
      return {
        weekly: snapshot.yt.weeklyViews,
        monthly: snapshot.yt.monthlyViews,
        source: snapshot.connectedYtV2 ? "YouTube Studio v2" : "Recent uploads (v3)",
      };
    }
    if (row.metricKey === "likes") {
      return {
        weekly: snapshot.yt.weeklyLikes,
        monthly: snapshot.yt.monthlyLikes,
        source: snapshot.connectedYtV2 ? "YouTube Studio v2" : "Recent uploads (v3)",
      };
    }
  }

  return { weekly: null, monthly: null, source: "Unmapped metric" };
}

/**
 * GET /api/targets?refresh=true
 * Aligns Google Sheet `Target Dashboard` goals with live Meta + YouTube metrics
 * across CCIS, SkilliZee, and Lata Ma'am.
 */
export async function GET(req) {
  const auth = requireSession(req, { scope: "targets" });
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const forceRefresh = searchParams.get("refresh") === "true" || searchParams.get("refresh") === "1";

    const { rows: sheetRows, fetchedAt: sheetFetchedAt } = await loadTargetSheetCached(forceRefresh);

    const allAccounts = await listPublicAccounts();
    const isAccountScoped =
      !auth.session.isAdmin &&
      !auth.session.roles?.includes("superadmin") &&
      Array.isArray(auth.session.allowedAccounts) &&
      auth.session.allowedAccounts.length > 0;

    const distinctBrands = Array.from(new Set(sheetRows.map((r) => r.brandKey)));
    const brandMap = {};

    await Promise.all(
      distinctBrands.map(async (brandKey) => {
        const matchedAccount = matchAccountForBrandKey(brandKey, allAccounts);
        if (isAccountScoped) {
          const allowed = matchedAccount
            ? canAccessAccount(auth.session, matchedAccount.id)
            : canAccessAccount(auth.session, brandKey);
          if (!allowed) return;
        }
        const snapshot = await getAccountMetricsSnapshot(matchedAccount, forceRefresh);
        brandMap[brandKey] = {
          account: matchedAccount
            ? {
                id: matchedAccount.id,
                name: matchedAccount.name,
                defaultUsername: matchedAccount.defaultUsername,
                youtubeChannel: matchedAccount.youtubeChannel,
              }
            : null,
          snapshot,
        };
      })
    );

    const visibleBrandKeys = new Set(Object.keys(brandMap));
    const alignedRows = sheetRows
      .filter((r) => visibleBrandKeys.has(r.brandKey))
      .map((row) => {
        const bundle = brandMap[row.brandKey];
        const actuals = resolveActualForRow(row, bundle?.snapshot || null);
        return {
          ...row,
          accountId: bundle?.account?.id || null,
          accountConfigured: Boolean(bundle?.account),
          source: actuals.source,
          weeklyProgress: evaluateTargetProgress(actuals.weekly, row.weekly),
          monthlyProgress: evaluateTargetProgress(actuals.monthly, row.monthly),
        };
      });

    return NextResponse.json({
      ok: true,
      sheetUrl: getTargetSheetEditUrl(),
      fetchedAt: sheetFetchedAt,
      rows: alignedRows,
      brands: Object.entries(brandMap).map(([brandKey, b]) => ({
        brandKey,
        label: sheetRows.find((r) => r.brandKey === brandKey)?.brandLabel || brandKey,
        account: b.account,
        connectedMeta: b.snapshot.connectedMeta,
        connectedYtV3: b.snapshot.connectedYtV3,
        connectedYtV2: b.snapshot.connectedYtV2,
      })),
    });
  } catch (error) {
    console.error("[Targets API] Error:", error);
    return NextResponse.json(
      { ok: false, error: error.message || "Failed to load aligned targets" },
      { status: 500 }
    );
  }
}
