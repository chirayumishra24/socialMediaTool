/**
 * Skilizee — Meta OAuth 2.0 & Token Management (Multi-Account)
 *
 * Handles the full OAuth lifecycle per account:
 * 1. Exchange authorization code for short-lived token
 * 2. Exchange short-lived → long-lived token (60 days)
 * 3. Refresh long-lived tokens before expiry
 * 4. Store/retrieve tokens from Firestore (keyed by accountId)
 * 5. Auto-discover connected IG accounts and FB Pages
 */

import { assertAccountId, getAccountById } from "../accounts";
import { getMetaConfig, buildGraphUrl, GRAPH_API_BASE } from "./meta-config";
import { selectPrimaryMetaPage } from "./publish-rules";
import { clearAccountResponseCache } from "./response-cache";
import { parseDebugToken, missingReadScopes } from "./connection-checks";

// ─── Token Storage (Firestore or in-memory fallback) ───────────

let firestoreDb = null;
const TOKENS_COLLECTION = "meta_tokens";

// Pre-multi-account token document, and the account that inherits it.
const LEGACY_TOKEN_DOC_ID = "primary";
const LEGACY_OWNER_ACCOUNT_ID = "skillizee";

// In-memory fallback when Firestore is unavailable (keyed by accountId)
const memoryTokenStore = {};

// ─── Read-through token cache ──────────────────────────────────
//
// getTokenData() is on the hot path: graphRequest() calls
// getInstagramSyncConfig(), which calls getValidAccessToken() AND
// getInstagramAccountId() — two Firestore document reads per Graph API call.
// A single content-calendar run makes 68-168 Graph calls, so that is 136-336
// reads of the same unchanged document, each costing a full network
// round-trip. Cache it for a short window instead.
//
// Writes invalidate the entry, so a refresh or disconnect on this instance is
// visible immediately. Across instances the entry can be at most TOKEN_CACHE_TTL_MS
// stale, which is harmless: tokens are long-lived (60 days) and getValidAccessToken
// re-refreshes anything inside its 7-day expiry window.
const TOKEN_CACHE_TTL_MS = 60 * 1000;
const tokenCache = new Map(); // accountId -> { data, expiresAt }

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

/** Drop a cached token — call after any write to the token document. */
export function invalidateTokenCache(accountId = null) {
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
    const app = apps.length > 0 ? getApp() : initializeApp({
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

// ─── Token CRUD ────────────────────────────────────────────────

/**
 * Save token data to Firestore (or memory fallback).
 * @param {object} tokenData
 * @param {string} accountId - Account ID for scoping
 */
export async function saveTokenData(tokenData, accountId) {
  assertAccountId(accountId, "saveTokenData");
  const data = {
    ...tokenData,
    accountId,
    updatedAt: new Date().toISOString(),
  };

  invalidateTokenCache(accountId);
  await clearAccountResponseCache(accountId).catch(() => {});

  const db = await getFirestore();
  if (db) {
    try {
      await db.collection(TOKENS_COLLECTION).doc(accountId).set(data, { merge: true });
      console.log(`[Meta Auth] Token saved to Firestore for account: ${accountId}`);
      writeTokenCache(accountId, data);
      return data;
    } catch (err) {
      console.error(`[Meta Auth] Firestore save failed for ${accountId}:`, err.message);
    }
  }

  // Memory fallback
  memoryTokenStore[accountId] = data;
  console.log(`[Meta Auth] Token saved to memory for ${accountId} (Firestore unavailable)`);
  return data;
}

/**
 * Retrieve stored token data.
 * @param {string} accountId
 */
export async function getTokenData(accountId) {
  assertAccountId(accountId, "getTokenData");
  const cached = readTokenCache(accountId);
  if (cached !== undefined) return cached;

  const db = await getFirestore();
  if (db) {
    try {
      const doc = await db.collection(TOKENS_COLLECTION).doc(accountId).get();
      if (doc.exists) {
        const data = doc.data();
        writeTokenCache(accountId, data);
        return data;
      }

      // Migration: before multi-account support every token lived at
      // meta_tokens/primary. Adopt it for the default account once, so the
      // existing Skillizee connection is not silently lost.
      if (accountId === LEGACY_OWNER_ACCOUNT_ID) {
        const legacy = await db.collection(TOKENS_COLLECTION).doc(LEGACY_TOKEN_DOC_ID).get();
        if (legacy.exists) {
          const data = { ...legacy.data(), accountId, migratedFrom: LEGACY_TOKEN_DOC_ID };
          await db.collection(TOKENS_COLLECTION).doc(accountId).set(data, { merge: true });
          console.log(`[Meta Auth] Migrated legacy token '${LEGACY_TOKEN_DOC_ID}' → '${accountId}'`);
          writeTokenCache(accountId, data);
          return data;
        }
      }
    } catch (err) {
      console.error(`[Meta Auth] Firestore read failed for ${accountId}:`, err.message);
    }
  }

  const fallback = memoryTokenStore[accountId] || null;
  writeTokenCache(accountId, fallback);
  return fallback;
}

/**
 * Delete stored token data (disconnect).
 * @param {string} accountId
 */
export async function deleteTokenData(accountId) {
  assertAccountId(accountId, "deleteTokenData");
  const db = await getFirestore();
  if (db) {
    try {
      await db.collection(TOKENS_COLLECTION).doc(accountId).delete();
    } catch (err) {
      console.error(`[Meta Auth] Firestore delete failed for ${accountId}:`, err.message);
    }
  }
  delete memoryTokenStore[accountId];
  invalidateTokenCache(accountId);
  await clearAccountResponseCache(accountId).catch(() => {});
}

// ─── OAuth Token Exchange ──────────────────────────────────────

/**
 * Exchange an authorization code for a short-lived access token.
 * @param {string} code
 * @param {string} accountId
 */
export async function exchangeCodeForToken(code, accountId) {
  const { config } = getMetaConfig(accountId);

  if (!config.appId || !config.appSecret || !config.redirectUri) {
    throw new Error(`${accountId}: APP_ID, APP_SECRET, and REDIRECT_URI are required`);
  }

  const url = buildGraphUrl("/oauth/access_token", {
    client_id: config.appId,
    client_secret: config.appSecret,
    redirect_uri: config.redirectUri,
    code,
  }, undefined, accountId);

  const res = await fetch(url, { method: "GET", cache: "no-store" });
  const data = await res.json();

  if (data.error) {
    throw new Error(data.error.message || "Failed to exchange code for token");
  }

  return {
    accessToken: data.access_token,
    tokenType: data.token_type || "bearer",
    expiresIn: data.expires_in || 3600,
    isShortLived: true,
  };
}

/**
 * Exchange a short-lived token for a long-lived token (60 days).
 */
export async function exchangeForLongLivedToken(shortLivedToken, accountId) {
  const { config } = getMetaConfig(accountId);

  const url = buildGraphUrl("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: config.appId,
    client_secret: config.appSecret,
    fb_exchange_token: shortLivedToken,
  }, undefined, accountId);

  const res = await fetch(url, { method: "GET", cache: "no-store" });
  const data = await res.json();

  if (data.error) {
    throw new Error(data.error.message || "Failed to exchange for long-lived token");
  }

  return {
    accessToken: data.access_token,
    tokenType: data.token_type || "bearer",
    expiresIn: data.expires_in || 5184000, // 60 days
    isShortLived: false,
  };
}

/**
 * Refresh a long-lived token (generates a new one valid for 60 more days).
 */
export async function refreshLongLivedToken(currentToken, accountId) {
  const { config } = getMetaConfig(accountId);

  const url = buildGraphUrl("/oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: config.appId,
    client_secret: config.appSecret,
    fb_exchange_token: currentToken,
  }, undefined, accountId);

  const res = await fetch(url, { method: "GET", cache: "no-store" });
  const data = await res.json();

  if (data.error) {
    throw new Error(data.error.message || "Failed to refresh token");
  }

  return {
    accessToken: data.access_token,
    tokenType: data.token_type || "bearer",
    expiresIn: data.expires_in || 5184000,
    isShortLived: false,
  };
}

// ─── Account Discovery ─────────────────────────────────────────

/**
 * Discover connected Facebook Pages and Instagram Business accounts.
 */
export async function discoverConnectedAccounts(accessToken, accountId) {
  // 1. Get user's Facebook Pages
  const pagesUrl = buildGraphUrl("/me/accounts", {
    fields: "id,name,access_token,category,instagram_business_account{id,username,name,profile_picture_url,followers_count}",
    access_token: accessToken,
  }, undefined, accountId);

  const pagesRes = await fetch(pagesUrl, { cache: "no-store" });
  const pagesData = await pagesRes.json();

  if (pagesData.error) {
    throw new Error(pagesData.error.message || "Failed to fetch connected pages");
  }

  const pages = (pagesData.data || []).map((page) => ({
    pageId: page.id,
    pageName: page.name,
    pageAccessToken: page.access_token,
    category: page.category || "",
    instagram: page.instagram_business_account
      ? {
          igAccountId: page.instagram_business_account.id,
          username: page.instagram_business_account.username,
          name: page.instagram_business_account.name,
          profilePic: page.instagram_business_account.profile_picture_url || "",
          followers: page.instagram_business_account.followers_count || 0,
        }
      : null,
  }));

  // 2. Get basic user info
  const meUrl = buildGraphUrl("/me", {
    fields: "id,name,email",
    access_token: accessToken,
  }, undefined, accountId);

  const meRes = await fetch(meUrl, { cache: "no-store" });
  const meData = await meRes.json();

  return {
    user: {
      id: meData.id || "",
      name: meData.name || "",
      email: meData.email || "",
    },
    pages,
    hasInstagram: pages.some((p) => p.instagram !== null),
  };
}

// ─── Get Valid Access Token ────────────────────────────────────

/**
 * Returns a valid access token, auto-refreshing if needed.
 * Priority: Firestore stored token → env variable → error
 * @param {string} accountId
 */
export async function getValidAccessToken(accountId) {
  // 1. Check stored token
  const stored = await getTokenData(accountId);

  if (stored?.accessToken) {
    const expiresAt = stored.expiresAt ? new Date(stored.expiresAt) : null;
    const now = new Date();

    // Token is still valid
    if (!expiresAt || expiresAt > now) {
      // Auto-refresh if expiring within 7 days
      if (expiresAt && (expiresAt - now) < 7 * 24 * 60 * 60 * 1000) {
        try {
          console.log(`[Meta Auth] [${accountId}] Token expiring soon, auto-refreshing...`);
          const refreshed = await refreshLongLivedToken(stored.accessToken, accountId);
          const newData = {
            ...stored,
            accessToken: refreshed.accessToken,
            expiresAt: new Date(Date.now() + refreshed.expiresIn * 1000).toISOString(),
            lastRefreshedAt: new Date().toISOString(),
          };
          await saveTokenData(newData, accountId);
          return newData.accessToken;
        } catch (err) {
          console.warn(`[Meta Auth] [${accountId}] Auto-refresh failed, using current token:`, err.message);
          return stored.accessToken;
        }
      }

      return stored.accessToken;
    }

    // Token expired — try to refresh
    try {
      console.log(`[Meta Auth] [${accountId}] Token expired, attempting refresh...`);
      const refreshed = await refreshLongLivedToken(stored.accessToken, accountId);
      const newData = {
        ...stored,
        accessToken: refreshed.accessToken,
        expiresAt: new Date(Date.now() + refreshed.expiresIn * 1000).toISOString(),
        lastRefreshedAt: new Date().toISOString(),
      };
      await saveTokenData(newData, accountId);
      return newData.accessToken;
    } catch {
      // Refresh failed — token is truly dead
    }
  }

  // 2. Fallback to env variable
  const { config } = getMetaConfig(accountId);
  if (config.accessToken) {
    return config.accessToken;
  }

  throw new Error(
    `No valid Meta access token for ${accountId}. Please connect your Meta account via Settings → Meta Connect.`
  );
}

/**
 * Get the connected Instagram account ID.
 * @param {string} accountId
 */
export async function getInstagramAccountId(accountId) {
  const stored = await getTokenData(accountId);
  if (stored?.igAccountId) return stored.igAccountId;

  const { config } = getMetaConfig(accountId);
  if (config.igAccountId) return config.igAccountId;

  throw new Error(`No Instagram account connected for ${accountId}. Please connect via Settings → Meta Connect.`);
}

/**
 * Get the connected Facebook Page ID and its page access token.
 * @param {string} accountId
 */
export async function getFacebookPageCredentials(accountId) {
  const stored = await getTokenData(accountId);
  if (stored?.fbPageId && stored?.pageAccessToken) {
    return { pageId: stored.fbPageId, pageAccessToken: stored.pageAccessToken };
  }

  const { config } = getMetaConfig(accountId);
  if (config.fbPageId) {
    const accessToken = await getValidAccessToken(accountId);
    return { pageId: config.fbPageId, pageAccessToken: accessToken };
  }

  throw new Error(`No Facebook Page connected for ${accountId}. Please connect via Settings → Meta Connect.`);
}

// ─── Full OAuth Flow (Code → Long-Lived Token → Store) ────────

/**
 * Complete OAuth flow: exchange code, upgrade to long-lived, discover accounts, store everything.
 * @param {string} code
 * @param {string} accountId
 */
export async function completeOAuthFlow(code, accountId) {
  // Step 1: Exchange code for short-lived token
  console.log(`[Meta Auth] [${accountId}] Step 1: Exchanging authorization code...`);
  const shortLived = await exchangeCodeForToken(code, accountId);

  // Step 2: Exchange for long-lived token
  console.log(`[Meta Auth] [${accountId}] Step 2: Upgrading to long-lived token...`);
  const longLived = await exchangeForLongLivedToken(shortLived.accessToken, accountId);

  // Step 3: Discover connected accounts
  console.log(`[Meta Auth] [${accountId}] Step 3: Discovering connected accounts...`);
  const accounts = await discoverConnectedAccounts(longLived.accessToken, accountId);

  // Step 4: Match the page belonging to this account (not blindly pages[0])
  const { config } = getMetaConfig(accountId);
  const account = getAccountById(accountId);
  const primaryPage = selectPrimaryMetaPage(accounts.pages, {
    fbPageId: config.fbPageId,
    igAccountId: config.igAccountId,
    defaultUsername: account.defaultUsername,
  });
  if (!primaryPage && accounts.pages.length > 0) {
    const seen = accounts.pages.map((p) => p.pageName || p.pageId).join(", ");
    throw new Error(
      `None of the Facebook Pages this login can access match ${account.name}` +
        `${account.defaultUsername ? ` (@${account.defaultUsername})` : ""}. Pages found: ${seen}. ` +
        `Log in as an admin of the ${account.name} Page and tick it (and its Instagram) in the Meta permission dialog.`
    );
  }
  const igAccount = primaryPage?.instagram || null;

  // Step 5: Store everything
  const tokenData = {
    accessToken: longLived.accessToken,
    expiresAt: new Date(Date.now() + longLived.expiresIn * 1000).toISOString(),
    isShortLived: false,
    user: accounts.user,
    fbPageId: primaryPage?.pageId || "",
    fbPageName: primaryPage?.pageName || "",
    pageAccessToken: primaryPage?.pageAccessToken || "",
    igAccountId: igAccount?.igAccountId || "",
    igUsername: igAccount?.username || "",
    igName: igAccount?.name || "",
    igProfilePic: igAccount?.profilePic || "",
    igFollowers: igAccount?.followers || 0,
    connectedAt: new Date().toISOString(),
    lastRefreshedAt: new Date().toISOString(),
    allPages: accounts.pages,
  };

  await saveTokenData(tokenData, accountId);
  console.log(`[Meta Auth] [${accountId}] OAuth flow complete. Connected:`, {
    fbPage: tokenData.fbPageName,
    igAccount: tokenData.igUsername,
  });

  return tokenData;
}

/**
 * Ask Meta for a token's validity, expiry and granted scopes via /debug_token.
 * The token inspects itself first (works whichever app issued it — e.g. a
 * Graph API Explorer token from another app), then the account's app token.
 * Returns null when Meta can't be asked; callers treat that as "expiry unknown".
 */
export async function inspectAccessToken(token, accountId) {
  assertAccountId(accountId, "inspectAccessToken");
  if (!token) return null;
  const { config } = getMetaConfig(accountId);
  const inspectors = [token];
  if (config.appId && config.appSecret) inspectors.push(`${config.appId}|${config.appSecret}`);

  for (const inspector of inspectors) {
    try {
      const url = buildGraphUrl("/debug_token", { input_token: token, access_token: inspector }, undefined, accountId);
      const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(6000) });
      const info = parseDebugToken(await res.json().catch(() => ({})));
      if (info) return info;
    } catch {
      // Network/timeout — try the next inspector.
    }
  }
  return null;
}

/** Token-document fields recorded from an inspection (never undefined: Firestore rejects it). */
function inspectionFields(info) {
  return {
    expiresAt: info?.expiresAt ?? null,
    tokenNeverExpires: Boolean(info?.neverExpires),
    dataAccessExpiresAt: info?.dataAccessExpiresAt ?? null,
    tokenScopes: info?.scopes ?? [],
    tokenAppId: info?.appId ?? null,
    tokenType: info?.type ?? null,
    tokenInspectedAt: new Date().toISOString(),
  };
}

/**
 * Connect an account directly using an Access Token + Instagram Business Account ID
 * (and optional Facebook Page ID) without an interactive OAuth round-trip.
 * Validates the token and discovers the IG handle/avatar from Meta Graph API.
 */
export async function saveDirectMetaCredentials(
  accountId,
  { accessToken, igAccountId, fbPageId = "" } = {}
) {
  assertAccountId(accountId, "saveDirectMetaCredentials");
  const token = String(accessToken || "").trim();
  const igId = String(igAccountId || "").trim();
  const pageId = String(fbPageId || "").trim();

  if (!token) throw new Error("Access Token is required");
  if (!igId && !pageId) throw new Error("Instagram Business Account ID or Facebook Page ID is required");

  let igInfo = null;
  if (igId) {
    const igUrl = buildGraphUrl(
      `/${igId}`,
      {
        fields: "id,username,name,profile_picture_url,followers_count",
        access_token: token,
      },
      undefined,
      accountId
    );
    const igRes = await fetch(igUrl, { cache: "no-store" });
    const igData = await igRes.json().catch(() => ({}));
    if (!igRes.ok || igData?.error) {
      throw new Error(igData?.error?.message || `Failed to verify Instagram Account ID ${igId}`);
    }
    igInfo = {
      igAccountId: igData.id || igId,
      username: igData.username || "",
      name: igData.name || igData.username || "",
      profilePic: igData.profile_picture_url || "",
      followers: Number(igData.followers_count || 0),
    };
  }

  let fbInfo = null;
  if (pageId) {
    const fbUrl = buildGraphUrl(
      `/${pageId}`,
      { fields: "id,name,access_token", access_token: token },
      undefined,
      accountId
    );
    const fbRes = await fetch(fbUrl, { cache: "no-store" });
    const fbData = await fbRes.json().catch(() => ({}));
    if (!fbRes.ok || fbData?.error) {
      throw new Error(fbData?.error?.message || `Failed to verify Facebook Page ID ${pageId}`);
    }
    fbInfo = {
      pageId: fbData.id || pageId,
      pageName: fbData.name || "",
      pageAccessToken: fbData.access_token || token,
    };
  }

  // Record the real expiry so the UI can warn before a pasted token dies.
  const inspection = await inspectAccessToken(token, accountId);
  if (inspection && !inspection.isValid) {
    throw new Error(`Meta says this access token is invalid${inspection.error ? `: ${inspection.error}` : "."}`);
  }

  const tokenData = {
    accessToken: token,
    ...inspectionFields(inspection),
    isShortLived: false,
    isDirectToken: true,
    fbPageId: fbInfo?.pageId || "",
    fbPageName: fbInfo?.pageName || "",
    pageAccessToken: fbInfo?.pageAccessToken || "",
    igAccountId: igInfo?.igAccountId || "",
    igUsername: igInfo?.username || "",
    igName: igInfo?.name || "",
    igProfilePic: igInfo?.profilePic || "",
    igFollowers: igInfo?.followers || 0,
    connectedAt: new Date().toISOString(),
    lastRefreshedAt: new Date().toISOString(),
  };

  return saveTokenData(tokenData, accountId);
}

/**
 * Get full connection status for the UI.
 * @param {string} accountId
 */
export async function getConnectionStatus(accountId) {
  let stored = await getTokenData(accountId);
  const { config, ready, missing } = getMetaConfig(accountId);

  // Tokens saved before expiry tracking existed: inspect once and record the
  // real expiry so "expiring soon" warnings work for them too.
  if (stored?.accessToken && stored.isDirectToken && !stored.expiresAt && !stored.tokenInspectedAt) {
    const inspection = await inspectAccessToken(stored.accessToken, accountId);
    stored = await saveTokenData({ ...stored, ...inspectionFields(inspection) }, accountId);
  }

  if (!stored && !config.accessToken) {
    return {
      connected: false,
      configured: ready,
      accountId,
      // getMetaConfig already reports the real env var names for this account
      // (META_APP_ID vs CCIS_META_APP_ID) — don't re-derive them from the id.
      missing,
      message: ready
        ? `Meta app configured for ${accountId} but no account connected. Click 'Connect' to begin.`
        : `Meta app credentials not configured for ${accountId}. Add credentials to .env.local.`,
    };
  }

  const expiresAt = stored?.expiresAt ? new Date(stored.expiresAt) : null;
  const now = new Date();
  const daysUntilExpiry = expiresAt ? Math.floor((expiresAt - now) / (1000 * 60 * 60 * 24)) : null;

  let tokenHealth = "healthy";
  let tokenError = "";
  if (expiresAt && expiresAt <= now) tokenHealth = "expired";
  else if (daysUntilExpiry !== null && daysUntilExpiry <= 7) tokenHealth = "expiring_soon";

  // Static env tokens carry no expiresAt; verify against Meta so an expired
  // env token doesn't masquerade as "Connected" and hide the Reconnect button.
  const activeToken = stored?.accessToken || config.accessToken;
  if (tokenHealth !== "expired" && activeToken && !expiresAt) {
    try {
      const probeUrl = buildGraphUrl("/me", { fields: "id", access_token: activeToken }, undefined, accountId);
      const probeRes = await fetch(probeUrl, { cache: "no-store", signal: AbortSignal.timeout(4000) });
      const probeData = await probeRes.json().catch(() => ({}));
      if (probeData?.error?.code === 190 || probeData?.error?.type === "OAuthException") {
        tokenHealth = "expired";
        tokenError = probeData.error.message || "Access token expired";
      }
    } catch {
      // Network/timeout — keep status optimistic rather than failing the settings page.
    }
  }

  return {
    connected: true,
    configured: ready,
    accountId,
    tokenHealth,
    tokenError: tokenError || undefined,
    daysUntilExpiry,
    expiresAt: expiresAt?.toISOString() || null,
    tokenNeverExpires: Boolean(stored?.tokenNeverExpires),
    // True when nobody knows when this token dies (env tokens, failed inspection).
    expiryUnknown: Boolean(activeToken && !expiresAt && !stored?.tokenNeverExpires),
    isDirectToken: Boolean(stored?.isDirectToken),
    missingScopes: stored?.tokenScopes?.length ? missingReadScopes(stored.tokenScopes) : [],
    user: stored?.user || null,
    facebook: stored?.fbPageId
      ? { pageId: stored.fbPageId, pageName: stored.fbPageName }
      : null,
    instagram: stored?.igAccountId
      ? {
          accountId: stored.igAccountId,
          username: stored.igUsername,
          name: stored.igName,
          profilePic: stored.igProfilePic,
          followers: stored.igFollowers,
        }
      : null,
    connectedAt: stored?.connectedAt || null,
    lastRefreshedAt: stored?.lastRefreshedAt || null,
    allPages: stored?.allPages || [],
  };
}
