/**
 * Client-side Stale-While-Revalidate cache for Meta / Instagram data.
 *
 * Prevents Dashboard, Campaigns, and Analytics tabs from re-querying Meta on
 * every tab switch or browser reload, while isolating every entry strictly by
 * `accountId` and `storagePrefix`.
 */

import { getAccountById, parseAccountId } from "./accounts.js";

export const DEFAULT_META_CACHE_TTL_MS = 5 * 60 * 1000;
export const DEEP_INSIGHTS_CACHE_TTL_MS = 15 * 60 * 1000;
export const META_CACHE_EVENT = "skilizee_meta_cache_updated";

const STORAGE_PREFIX_TAG = "_meta_cache_";
const memoryCache = new Map();
const inflightRequests = new Map();

function compoundKey(accountId, key) {
  return `${accountId}::${key}`;
}

function storageKey(accountId, key) {
  const account = getAccountById(accountId);
  return `${account.storagePrefix}${STORAGE_PREFIX_TAG}${key}`;
}

function getStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function emitCacheEvent(accountId, key) {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(META_CACHE_EVENT, { detail: { accountId, key } }));
  } catch {
    // Ignore non-DOM environments
  }
}

export function defaultShouldCache(data) {
  return Boolean(data && data.ok !== false && !data.needsManualInput);
}

/**
 * Read a cached response for `accountId` + `key`.
 * @returns {{ data: any, fetchedAt: number, isFresh: boolean } | null}
 */
export function readMetaCache(
  accountId,
  key,
  { ttlMs = DEFAULT_META_CACHE_TTL_MS, now = Date.now(), storage } = {}
) {
  const acct = parseAccountId(accountId);
  if (!acct || !key) return null;

  const memKey = compoundKey(acct, key);
  let entry = memoryCache.get(memKey) || null;

  if (!entry) {
    const store = getStorage(storage);
    if (store) {
      try {
        const raw = store.getItem(storageKey(acct, key));
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.fetchedAt === "number" && "data" in parsed) {
            entry = parsed;
            memoryCache.set(memKey, entry);
          }
        }
      } catch {
        // Corrupt entry — treat as miss
      }
    }
  }

  if (!entry) return null;
  const ageMs = Math.max(0, now - entry.fetchedAt);
  return {
    data: entry.data,
    fetchedAt: entry.fetchedAt,
    isFresh: ageMs < ttlMs,
  };
}

/**
 * Persist a response in both in-memory cache and account-prefixed localStorage.
 */
export function writeMetaCache(
  accountId,
  key,
  data,
  { now = Date.now(), storage, silent = false } = {}
) {
  const acct = parseAccountId(accountId);
  if (!acct || !key) return null;

  const entry = { data, fetchedAt: now };
  memoryCache.set(compoundKey(acct, key), entry);

  const store = getStorage(storage);
  if (store) {
    try {
      store.setItem(storageKey(acct, key), JSON.stringify(entry));
    } catch {
      // Ignore QuotaExceededError / private browsing restrictions
    }
  }

  if (!silent) emitCacheEvent(acct, key);
  return entry;
}

/**
 * Remove one cached key, or every cached Meta entry for `accountId`.
 */
export function clearMetaCache(accountId, key = null, { storage } = {}) {
  const acct = parseAccountId(accountId);
  if (!acct) return;

  if (key) {
    memoryCache.delete(compoundKey(acct, key));
    inflightRequests.delete(compoundKey(acct, key));
    const store = getStorage(storage);
    if (store) {
      try {
        store.removeItem(storageKey(acct, key));
      } catch {}
    }
    emitCacheEvent(acct, key);
    return;
  }

  const prefix = `${acct}::`;
  for (const k of memoryCache.keys()) {
    if (k.startsWith(prefix)) memoryCache.delete(k);
  }
  for (const k of inflightRequests.keys()) {
    if (k.startsWith(prefix)) inflightRequests.delete(k);
  }

  const store = getStorage(storage);
  if (store) {
    try {
      const lsPrefix = `${getAccountById(acct).storagePrefix}${STORAGE_PREFIX_TAG}`;
      const toRemove = [];
      for (let i = 0; i < store.length; i++) {
        const name = store.key(i);
        if (name && name.startsWith(lsPrefix)) toRemove.push(name);
      }
      toRemove.forEach((name) => store.removeItem(name));
    } catch {}
  }

  emitCacheEvent(acct, null);
}

/**
 * Fetch with TTL caching and in-flight request deduplication.
 * Never caches failed / `needsManualInput` payloads by default.
 */
export async function fetchWithMetaCache(
  accountId,
  key,
  fetcher,
  {
    ttlMs = DEFAULT_META_CACHE_TTL_MS,
    force = false,
    shouldCache = defaultShouldCache,
    now = Date.now(),
    storage,
  } = {}
) {
  const acct = parseAccountId(accountId);
  if (!acct) throw new Error("Valid accountId is required");

  if (!force) {
    const cached = readMetaCache(acct, key, { ttlMs, now, storage });
    if (cached?.isFresh) {
      return { data: cached.data, fetchedAt: cached.fetchedAt, fromCache: true };
    }
  }

  const memKey = compoundKey(acct, key);
  if (!force && inflightRequests.has(memKey)) {
    return inflightRequests.get(memKey);
  }

  const pending = Promise.resolve()
    .then(() => fetcher(force))
    .then((data) => {
      const ts = Date.now();
      if (shouldCache(data)) {
        writeMetaCache(acct, key, data, { now: ts, storage });
      }
      return { data, fetchedAt: ts, fromCache: false };
    })
    .finally(() => {
      if (inflightRequests.get(memKey) === pending) {
        inflightRequests.delete(memKey);
      }
    });

  inflightRequests.set(memKey, pending);
  return pending;
}

/** Human-readable cache age ("just now", "3m ago", "1h ago"). */
export function formatCacheAge(fetchedAt, now = Date.now()) {
  if (!fetchedAt || typeof fetchedAt !== "number") return "";
  const mins = Math.max(0, Math.floor((now - fetchedAt) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}
