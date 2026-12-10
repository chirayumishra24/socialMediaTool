/**
 * Server-side response cache for expensive Meta Graph API reads.
 *
 * Uses an in-memory Map for hot instances backed by Firestore (`meta_response_cache`)
 * so serverless cold starts and fresh browsers reuse recent Meta reads without
 * burning the 200 calls/hr Instagram quota.
 */

import { assertAccountId } from "../accounts.js";

export const SCRAPE_CACHE_TTL_MS = 5 * 60 * 1000;
export const INSIGHTS_CACHE_TTL_MS = 5 * 60 * 1000;
export const DEEP_CACHE_TTL_MS = 15 * 60 * 1000;

const COLLECTION = "meta_response_cache";
const memoryCache = new Map();
let firestoreDb = null;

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

function docIdFor(accountId, key) {
  assertAccountId(accountId, "responseCache");
  const safeKey = String(key || "").replace(/[^a-zA-Z0-9._:-]/g, "_").slice(0, 120);
  return `${accountId}__${safeKey}`;
}

export async function getCachedMetaResponse(
  accountId,
  key,
  { ttlMs = SCRAPE_CACHE_TTL_MS, allowStale = false } = {}
) {
  const id = docIdFor(accountId, key);
  const now = Date.now();

  const memHit = memoryCache.get(id);
  if (memHit && (allowStale || now - memHit.fetchedAtMs < ttlMs)) {
    return {
      data: memHit.data,
      fetchedAt: memHit.fetchedAt,
      stale: now - memHit.fetchedAtMs >= ttlMs,
    };
  }

  const db = await getFirestore();
  if (!db) return null;

  try {
    const snap = await db.collection(COLLECTION).doc(id).get();
    if (!snap.exists) return null;
    const record = snap.data();
    const fetchedAtMs = Number(record?.fetchedAtMs || 0);
    if (!record?.data || !fetchedAtMs) return null;
    const isStale = now - fetchedAtMs >= ttlMs;
    if (!allowStale && isStale) return null;

    memoryCache.set(id, { data: record.data, fetchedAt: record.fetchedAt, fetchedAtMs });
    return { data: record.data, fetchedAt: record.fetchedAt, stale: isStale };
  } catch (err) {
    console.warn(`[Meta Cache] Firestore read failed for ${id}:`, err.message);
    return null;
  }
}

export async function setCachedMetaResponse(accountId, key, data) {
  const id = docIdFor(accountId, key);
  const fetchedAtMs = Date.now();
  const fetchedAt = new Date(fetchedAtMs).toISOString();
  const safeData = JSON.parse(JSON.stringify(data));

  memoryCache.set(id, { data: safeData, fetchedAt, fetchedAtMs });

  const db = await getFirestore();
  if (!db) return;

  try {
    await db.collection(COLLECTION).doc(id).set({
      accountId,
      key,
      data: safeData,
      fetchedAt,
      fetchedAtMs,
    });
  } catch (err) {
    console.warn(`[Meta Cache] Firestore write failed for ${id}:`, err.message);
  }
}

export async function clearAccountResponseCache(accountId) {
  assertAccountId(accountId, "clearAccountResponseCache");
  const prefix = `${accountId}__`;

  for (const k of memoryCache.keys()) {
    if (k.startsWith(prefix)) memoryCache.delete(k);
  }

  const db = await getFirestore();
  if (!db) return;

  try {
    const { FieldPath } = await import("firebase-admin/firestore");
    const snap = await db
      .collection(COLLECTION)
      .where(FieldPath.documentId(), ">=", prefix)
      .where(FieldPath.documentId(), "<=", `${prefix}\uf8ff`)
      .get();

    if (snap.empty) return;
    const batch = db.batch();
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (err) {
    console.warn(`[Meta Cache] Firestore clear failed for ${accountId}:`, err.message);
  }
}
