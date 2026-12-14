/**
 * Per-account "Check connection" report: runs the same checks that used to be
 * done by hand in Graph API Explorer (token, permissions, Instagram account,
 * Page link, insights access, YouTube) and explains each failure.
 *
 * Costs ~4 Instagram Graph calls per run (counted by graphRequest) plus one
 * /debug_token call, so it is safe to run on demand.
 */

import { getAccountById } from "../accounts";
import { getMetaConfig } from "./meta-config";
import { graphRequest } from "./instagram";
import {
  getTokenData,
  saveTokenData,
  getValidAccessToken,
  getInstagramAccountId,
  inspectAccessToken,
} from "./meta-auth";
import { classifyMetaError } from "./meta-errors";
import {
  evaluateTokenCheck,
  evaluateScopesCheck,
  evaluatePageLinkCheck,
  summarizeChecks,
} from "./connection-checks";
import { getYouTubeTokenData, getValidYouTubeAccessToken } from "../youtube/youtube-auth";

const DAY_SEC = 86_400;

function failFromError(id, label, err) {
  const { message, detail, fix } = classifyMetaError(err);
  return { id, label, status: "fail", detail: detail && detail !== message ? `${message} (${detail})` : message, fix };
}

async function youtubeChecks(account) {
  const checks = [];
  const ytToken = await getYouTubeTokenData(account.id).catch(() => null);
  const channel = account.youtubeChannel || ytToken?.channelId || "";
  if (!channel) {
    checks.push({ id: "yt_channel", label: "YouTube channel", status: "skip", detail: "No YouTube channel configured for this account." });
    return checks;
  }
  checks.push(
    process.env.YOUTUBE_API_KEY
      ? { id: "yt_channel", label: "YouTube channel", status: "pass", detail: `Public stats read for ${account.youtubeChannel || ytToken?.channelTitle || channel}.` }
      : {
          id: "yt_channel",
          label: "YouTube channel",
          status: "fail",
          detail: "YOUTUBE_API_KEY is not configured on the server.",
          fix: "Add YOUTUBE_API_KEY to the deployment config.",
        }
  );

  if (!ytToken?.refreshToken) {
    checks.push({
      id: "yt_studio",
      label: "YouTube Studio analytics",
      status: "warn",
      detail: "Not connected: watch time, traffic sources and demographics are unavailable.",
      fix: "Open YouTube Analytics and click Connect Studio (needs the channel owner's Google login).",
    });
    return checks;
  }
  try {
    await getValidYouTubeAccessToken(account.id);
    checks.push({ id: "yt_studio", label: "YouTube Studio analytics", status: "pass", detail: `Connected as ${ytToken.channelTitle || "the channel owner"}.` });
  } catch (err) {
    checks.push({
      id: "yt_studio",
      label: "YouTube Studio analytics",
      status: "fail",
      detail: err.message,
      fix: "Disconnect and reconnect Studio in YouTube Analytics.",
    });
  }
  return checks;
}

export async function runConnectionHealthCheck(accountId) {
  const account = getAccountById(accountId);
  const checks = [];
  const { ready, missing, config } = getMetaConfig(accountId);
  const stored = await getTokenData(accountId).catch(() => null);

  let token = null;
  try {
    token = await getValidAccessToken(accountId);
    const source = stored?.accessToken
      ? stored.isDirectToken
        ? "token saved under Admin → Edit / Connect"
        : "Meta login (OAuth) connection"
      : "server environment variable";
    checks.push({ id: "credentials", label: "Meta connection", status: "pass", detail: `Using the ${source}.` });
  } catch (err) {
    checks.push(failFromError("credentials", "Meta connection", err));
  }

  if (!ready) {
    checks.push({
      id: "app",
      label: "Meta app credentials",
      status: "warn",
      detail: `Missing ${missing.join(", ")}. Only needed for the Connect button and automatic token refresh.`,
      fix: "Add them to the deployment config if you want OAuth connect and auto-refresh.",
    });
  }

  if (token) {
    const inspection = await inspectAccessToken(token, accountId);
    checks.push(evaluateTokenCheck(inspection));
    checks.push(evaluateScopesCheck(inspection));

    // Keep the stored expiry current so dashboard warnings match what Meta says.
    if (inspection && stored?.isDirectToken && stored.accessToken === token && (stored.expiresAt ?? null) !== inspection.expiresAt) {
      await saveTokenData(
        {
          ...stored,
          expiresAt: inspection.expiresAt,
          tokenNeverExpires: inspection.neverExpires,
          tokenScopes: inspection.scopes,
          tokenInspectedAt: new Date().toISOString(),
        },
        accountId
      ).catch(() => {});
    }

    let igId = null;
    try {
      igId = await getInstagramAccountId(accountId);
      const profile = await graphRequest(`/${igId}`, { fields: "username,followers_count" }, accountId);
      const expected = String(account.defaultUsername || "").replace(/^@/, "").toLowerCase();
      const actual = String(profile?.username || "").toLowerCase();
      checks.push(
        expected && actual && expected !== actual
          ? {
              id: "instagram",
              label: "Instagram account",
              status: "warn",
              detail: `Reads @${profile.username}, but this account's username is set to @${account.defaultUsername}.`,
              fix: "Correct the username under Admin → Edit / Connect.",
            }
          : {
              id: "instagram",
              label: "Instagram account",
              status: "pass",
              detail: `Reads @${profile?.username} (${Number(profile?.followers_count || 0).toLocaleString()} followers).`,
            }
      );
    } catch (err) {
      checks.push(failFromError("instagram", "Instagram account", err));
    }

    const pageId = stored?.fbPageId || config.fbPageId;
    if (!pageId) {
      checks.push({
        id: "page_link",
        label: "Instagram ↔ Facebook Page link",
        status: "warn",
        detail: "No Facebook Page ID saved, so the link can't be checked.",
        fix: "Add the Page ID under Admin → Edit / Connect.",
      });
    } else {
      try {
        const page = await graphRequest(`/${pageId}`, { fields: "name,instagram_business_account" }, accountId);
        checks.push(evaluatePageLinkCheck(page, igId));
      } catch (err) {
        checks.push(failFromError("page_link", "Instagram ↔ Facebook Page link", err));
      }
    }

    if (igId) {
      try {
        const until = Math.floor(Date.now() / 1000);
        const payload = await graphRequest(
          `/${igId}/insights`,
          { metric: "views", period: "day", metric_type: "total_value", since: until - 7 * DAY_SEC, until },
          accountId
        );
        const views = payload?.data?.[0]?.total_value?.value;
        checks.push({
          id: "insights",
          label: "Account insights (views, profile visits)",
          status: "pass",
          detail: typeof views === "number" ? `${views.toLocaleString()} views in the last 7 days.` : "Meta answered.",
        });
      } catch (err) {
        checks.push(failFromError("insights", "Account insights (views, profile visits)", err));
      }
    }
  }

  checks.push(...(await youtubeChecks(account)));

  return {
    accountId,
    accountName: account.name,
    checkedAt: new Date().toISOString(),
    overall: summarizeChecks(checks),
    checks,
  };
}
