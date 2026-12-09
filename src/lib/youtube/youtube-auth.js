/**
 * Skilizee — YouTube / Google OAuth 2.0 & Token Management (Multi-Account)
 *
 * Manages offline refresh tokens in Firestore (`youtube_tokens/<accountId>`)
 * so each brand account can access private YouTube Analytics API v2 reports
 * (watch time, average view duration, retention %, traffic sources,
 * subscriber gain/loss, and demographics).
 */

import { assertAccountId } from "../accounts.js";
import { clearAccountResponseCache } from "../meta/response-cache.js";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const YT_CHANNELS_URL = "https://www.googleapis.com/youtube/v3/channels";

export const YOUTUBE_OAUTH_NONCE_COOKIE = "skz_yt_oauth_nonce";
export const YOUTUBE_SCOPES = [
  "https://www.googleapis.com/auth/yt-analytics.readonly",
  "https://www.googleapis.com/auth/youtube.readonly",
];

const TOKENS_COLLECTION = "youtube_tokens";
const TOKEN_CACHE_TTL_MS = 60 * 1000;
const tokenCache = new Map();
const memoryTokenStore = {};
let firestoreDb = null;

function readTokenCache(accountId) {
  const hit = tokenCache.get(accountId);
  if (!hit) return undefined;
  if (Date.now() > hit.expiresAt) {
    tokenCache.delete(accountId);
    return undefined;
  }
  return hit.data;
}

function writeTokenCache(accountId, data) {
  tokenCache.set(accountId, { data, expiresAt: Date.now() + TOKEN_CACHE_TTL_MS });
}

export function invalidateYouTubeTokenCache(accountId = null) {
  if (accountId) tokenCache.delete(accountId);
  else tokenCache.clear();
}

async function getFirestore() {
  if (firestoreDb) return firestoreDb;
  try {
    const { getApps, getApp, initializeApp, cert } = await import("firebase-admin/app");
    const { getFirestore: getFs } = await import("firebase-admin/firestore");

    const projectId = process.env.FIREBASE_PROJECT_ID;
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const privateKey = process.env.FIREBASE_PRIVATE_KEY;
    if (!projectId || !clientEmail || !privateKey) return null;

    const apps = getApps();
    const app =
      apps.length > 0
        ? getApp()
        : initializeApp({
            credential: cert({
              projectId,
              clientEmail,
              privateKey: privateKey.replace(/\\n/g, "\n"),
            }),
          });

    firestoreDb = getFs(app);
    return firestoreDb;
  } catch {
    return null;
  }
}

export function getGoogleOAuthConfig(originOverride = null) {
  const clientId = process.env.GOOGLE_CLIENT_ID || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET || "";
  const baseUrl = (
    originOverride ||
    process.env.NEXT_PUBLIC_APP_URL ||
    "http://localhost:3000"
  ).replace(/\/$/, "");
  const redirectUri = `${baseUrl}/api/youtube/auth/callback`;

  return {
    clientId,
    clientSecret,
    redirectUri,
    configured: Boolean(clientId && clientSecret),
  };
}

export function buildYouTubeOAuthUrl(nonce, accountId, originOverride = null) {
  assertAccountId(accountId, "buildYouTubeOAuthUrl");
  const { clientId, redirectUri, configured } = getGoogleOAuthConfig(originOverride);
  if (!configured) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured.");
  }

  const state = JSON.stringify({ n: nonce, a: accountId, o: originOverride || "" });
  const encodedState = Buffer.from(state, "utf8").toString("base64url");

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: YOUTUBE_SCOPES.join(" "),
    access_type: "offline",
    prompt: "consent select_account",
    include_granted_scopes: "true",
    state: encodedState,
  });

  return `${GOOGLE_AUTH_URL}?${params.toString()}`;
}

export function parseYouTubeOAuthState(stateParam) {
  if (!stateParam || typeof stateParam !== "string") return { accountId: null, nonce: null, origin: "" };
  try {
    const parsed = JSON.parse(Buffer.from(stateParam, "base64url").toString("utf8"));
    return {
      accountId: typeof parsed?.a === "string" ? parsed.a : null,
      nonce: typeof parsed?.n === "string" ? parsed.n : null,
      origin: typeof parsed?.o === "string" ? parsed.o : "",
    };
  } catch {
    return { accountId: null, nonce: null, origin: "" };
  }
}

export async function getYouTubeTokenData(accountId) {
  assertAccountId(accountId, "getYouTubeTokenData");

  const cached = readTokenCache(accountId);
  if (cached !== undefined) return cached;

  const db = await getFirestore();
  if (db) {
    try {
      const snap = await db.collection(TOKENS_COLLECTION).doc(accountId).get();
      if (snap.exists) {
        const data = snap.data();
        writeTokenCache(accountId, data);
        return data;
      }
      writeTokenCache(accountId, null);
      return null;
    } catch (err) {
      console.warn(`[YouTube Auth] [${accountId}] Firestore read failed:`, err.message);
    }
  }

  return memoryTokenStore[accountId] || null;
}

export async function saveYouTubeTokenData(tokenData, accountId) {
  assertAccountId(accountId, "saveYouTubeTokenData");
  const clean = JSON.parse(
    JSON.stringify({
      ...tokenData,
      accountId,
      updatedAt: new Date().toISOString(),
    })
  );

  memoryTokenStore[accountId] = clean;
  writeTokenCache(accountId, clean);

  const db = await getFirestore();
  if (db) {
    await db.collection(TOKENS_COLLECTION).doc(accountId).set(clean);
  }
  await clearAccountResponseCache(accountId).catch(() => {});
  return clean;
}

export async function deleteYouTubeTokenData(accountId) {
  assertAccountId(accountId, "deleteYouTubeTokenData");
  delete memoryTokenStore[accountId];
  invalidateYouTubeTokenCache(accountId);

  const db = await getFirestore();
  if (db) {
    await db.collection(TOKENS_COLLECTION).doc(accountId).delete();
  }
  await clearAccountResponseCache(accountId).catch(() => {});
  return true;
}

async function fetchOwnYouTubeChannel(accessToken) {
  const url = new URL(YT_CHANNELS_URL);
  url.searchParams.set("part", "snippet,statistics");
  url.searchParams.set("mine", "true");
  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    throw new Error(data?.error?.message || "Failed to identify authorized YouTube channel");
  }
  const item = data.items?.[0];
  if (!item) {
    throw new Error("No YouTube channel found on that Google account. Make sure you selected the Brand Account owning the channel.");
  }
  return {
    channelId: item.id,
    channelTitle: item.snippet?.title || "",
    channelHandle: item.snippet?.customUrl || "",
    thumbnail: item.snippet?.thumbnails?.default?.url || "",
  };
}

export async function completeYouTubeOAuthFlow(code, accountId, originOverride = null) {
  assertAccountId(accountId, "completeYouTubeOAuthFlow");
  const { clientId, clientSecret, redirectUri, configured } = getGoogleOAuthConfig(originOverride);
  if (!configured) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured.");
  }

  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  const tokenJson = await tokenRes.json().catch(() => ({}));
  if (!tokenRes.ok || tokenJson.error) {
    throw new Error(tokenJson.error_description || tokenJson.error || "Google token exchange failed");
  }

  const existing = await getYouTubeTokenData(accountId);
  const accessToken = tokenJson.access_token;
  const refreshToken = tokenJson.refresh_token || existing?.refreshToken || "";
  if (!refreshToken) {
    throw new Error("Google did not return a refresh token. Revoke app access and reconnect with consent.");
  }

  const channelMeta = await fetchOwnYouTubeChannel(accessToken);
  const expiresAt = Date.now() + Number(tokenJson.expires_in || 3600) * 1000;

  return saveYouTubeTokenData(
    {
      accessToken,
      refreshToken,
      expiresAt,
      scope: tokenJson.scope || YOUTUBE_SCOPES.join(" "),
      ...channelMeta,
      connectedAt: existing?.connectedAt || new Date().toISOString(),
    },
    accountId
  );
}

export async function getValidYouTubeAccessToken(accountId) {
  const tokenData = await getYouTubeTokenData(accountId);
  if (!tokenData?.refreshToken) return null;

  const bufferMs = 120 * 1000;
  if (tokenData.accessToken && tokenData.expiresAt && Date.now() + bufferMs < tokenData.expiresAt) {
    return { accessToken: tokenData.accessToken, tokenData };
  }

  const { clientId, clientSecret, configured } = getGoogleOAuthConfig();
  if (!configured) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured.");
  }

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: tokenData.refreshToken,
    grant_type: "refresh_token",
  });

  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
    signal: AbortSignal.timeout(10000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    throw new Error(json.error_description || json.error || "Failed to refresh Google OAuth token");
  }

  const updated = await saveYouTubeTokenData(
    {
      ...tokenData,
      accessToken: json.access_token,
      expiresAt: Date.now() + Number(json.expires_in || 3600) * 1000,
    },
    accountId
  );

  return { accessToken: updated.accessToken, tokenData: updated };
}
