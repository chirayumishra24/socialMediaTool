/**
 * Server-side Firestore store for dynamically added Meta & YouTube accounts.
 *
 * Built-in accounts (`skillizee`, `ccis`) always exist; documents in
 * `meta_accounts` either add new brand accounts or attach extra metadata
 * (such as `youtubeChannel` or `kraTargets`) to built-in ones.
 */

import {
  BUILTIN_ACCOUNTS,
  getAllAccounts,
  normalizeAccountEntry,
  parseAccountId,
  registerDynamicAccounts,
} from "../accounts.js";

const COLLECTION = "meta_accounts";
const CACHE_TTL_MS = 60 * 1000;

let firestoreDb = null;
const memoryAccounts = new Map();
let lastLoadedAt = 0;
let inFlightLoad = null;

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

export function invalidateAccountCache() {
  lastLoadedAt = 0;
  inFlightLoad = null;
}

/**
 * Load dynamic accounts from Firestore into the shared in-process registry.
 * Cached for 60s and deduplicated across concurrent cold-start callers.
 */
export async function ensureAccountsLoaded(force = false) {
  if (!force && lastLoadedAt && Date.now() - lastLoadedAt < CACHE_TTL_MS) {
    return getAllAccounts();
  }
  if (!force && inFlightLoad) {
    return inFlightLoad;
  }

  inFlightLoad = (async () => {
    const db = await getFirestore();
    if (db) {
      try {
        const snap = await db.collection(COLLECTION).get();
        const rows = [];
        memoryAccounts.clear();
        snap.forEach((doc) => {
          const data = doc.data();
          if (data?.id) {
            memoryAccounts.set(data.id, data);
            rows.push(data);
          }
        });
        registerDynamicAccounts(rows, { replace: true });
        lastLoadedAt = Date.now();
        return getAllAccounts();
      } catch (err) {
        console.error("[Account Store] Firestore read failed:", err.message);
      }
    }

    registerDynamicAccounts([...memoryAccounts.values()], { replace: true });
    lastLoadedAt = Date.now();
    return getAllAccounts();
  })();

  try {
    return await inFlightLoad;
  } finally {
    inFlightLoad = null;
  }
}

/** Async strict account resolver for server routes (ensures dynamic accounts are loaded). */
export async function resolveServerAccountId(rawAccountId) {
  await ensureAccountsLoaded();
  return parseAccountId(rawAccountId);
}

/** Return raw secret config for a dynamic account (server-only). */
export function getDynamicAccountSecretRecord(accountId) {
  const rec = memoryAccounts.get(accountId);
  if (!rec) return null;
  return {
    metaAppId: rec.metaAppId || "",
    metaAppSecret: rec.metaAppSecret || "",
  };
}

/** Strip secret fields before returning accounts to the client. */
export function toPublicAccount(account) {
  if (!account) return null;
  const { metaAppSecret: _secret, ...rest } = account;
  return {
    ...rest,
    hasMetaAppSecret: Boolean(account.metaAppSecret || account.hasMetaAppSecret),
  };
}

export async function listPublicAccounts({ allowedAccounts = null, force = false } = {}) {
  const all = await ensureAccountsLoaded(force);
  const list = Object.values(all).map(toPublicAccount);
  if (Array.isArray(allowedAccounts) && allowedAccounts.length > 0) {
    const allowed = new Set(allowedAccounts);
    return list.filter((a) => allowed.has(a.id));
  }
  return list;
}

export async function saveDynamicAccount(input) {
  await ensureAccountsLoaded();
  const normalized = normalizeAccountEntry(input);
  if (!normalized) {
    throw new Error("A valid account id (lowercase letters, numbers, - or _) is required.");
  }

  const existing = memoryAccounts.get(normalized.id) || {};
  const record = JSON.parse(
    JSON.stringify({
      id: normalized.id,
      name: normalized.name,
      shortName: normalized.shortName,
      subtitle: normalized.subtitle,
      logo: normalized.logo,
      accentColor: normalized.accentColor,
      defaultUsername: normalized.defaultUsername,
      youtubeChannel: normalized.youtubeChannel,
      storagePrefix: normalized.storagePrefix,
      brand: normalized.brand,
      metaEnvPrefix: normalized.metaEnvPrefix || null,
      ccisInstagramTargets: Boolean(input.ccisInstagramTargets ?? existing.ccisInstagramTargets),
      metaAppId: input.metaAppId !== undefined ? String(input.metaAppId || "").trim() : existing.metaAppId || "",
      metaAppSecret:
        input.metaAppSecret && String(input.metaAppSecret).trim()
          ? String(input.metaAppSecret).trim()
          : existing.metaAppSecret || "",
      updatedAt: new Date().toISOString(),
      createdAt: existing.createdAt || new Date().toISOString(),
    })
  );

  const db = await getFirestore();
  if (db) {
    await db.collection(COLLECTION).doc(record.id).set(record, { merge: true });
  }
  memoryAccounts.set(record.id, record);
  registerDynamicAccounts([record]);
  lastLoadedAt = Date.now();
  return toPublicAccount(normalizeAccountEntry(record));
}

export async function deleteDynamicAccount(accountId) {
  await ensureAccountsLoaded();
  const id = parseAccountId(accountId);
  if (!id) throw new Error("Account not found");
  if (Object.hasOwn(BUILTIN_ACCOUNTS, id)) {
    throw new Error("Built-in accounts cannot be deleted");
  }

  const db = await getFirestore();
  if (db) {
    await db.collection(COLLECTION).doc(id).delete();
  }
  memoryAccounts.delete(id);
  registerDynamicAccounts([...memoryAccounts.values()], { replace: true });
  lastLoadedAt = Date.now();
  return true;
}
