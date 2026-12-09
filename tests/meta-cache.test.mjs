import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readMetaCache,
  writeMetaCache,
  clearMetaCache,
  fetchWithMetaCache,
  formatCacheAge,
} from "../src/lib/meta-cache.js";

function makeStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test("writeMetaCache and readMetaCache isolate accounts and report freshness", () => {
  const storage = makeStorage();
  clearMetaCache("skillizee", null, { storage });
  clearMetaCache("ccis", null, { storage });

  const t0 = 1_700_000_000_000;
  writeMetaCache("skillizee", "scrape:skillizee.io", { ok: true, posts: [1] }, { now: t0, storage });
  writeMetaCache("ccis", "scrape:ccis.india", { ok: true, posts: [2] }, { now: t0, storage });

  const sk = readMetaCache("skillizee", "scrape:skillizee.io", { ttlMs: 60_000, now: t0 + 10_000, storage });
  assert.deepEqual(sk.data.posts, [1]);
  assert.equal(sk.isFresh, true);

  const cc = readMetaCache("ccis", "scrape:ccis.india", { ttlMs: 60_000, now: t0 + 70_000, storage });
  assert.deepEqual(cc.data.posts, [2]);
  assert.equal(cc.isFresh, false);

  assert.equal(readMetaCache("skillizee", "scrape:ccis.india", { storage }), null);
});

test("fetchWithMetaCache reuses fresh hits, skips caching failures, and deduplicates in-flight calls", async () => {
  const storage = makeStorage();
  clearMetaCache("skillizee", null, { storage });

  let calls = 0;
  const okRes = await fetchWithMetaCache(
    "skillizee",
    "insights:week",
    async () => {
      calls += 1;
      return { ok: true, platforms: ["instagram"] };
    },
    { ttlMs: 60_000, storage }
  );
  assert.equal(okRes.fromCache, false);
  assert.equal(calls, 1);

  const cachedRes = await fetchWithMetaCache(
    "skillizee",
    "insights:week",
    async () => {
      calls += 1;
      return { ok: true, platforms: ["instagram"] };
    },
    { ttlMs: 60_000, storage }
  );
  assert.equal(cachedRes.fromCache, true);
  assert.equal(calls, 1);

  const forcedRes = await fetchWithMetaCache(
    "skillizee",
    "insights:week",
    async () => {
      calls += 1;
      return { ok: true, platforms: ["instagram", "facebook"] };
    },
    { ttlMs: 60_000, force: true, storage }
  );
  assert.equal(forcedRes.fromCache, false);
  assert.equal(calls, 2);

  // Never cache needsManualInput or failed payloads
  await fetchWithMetaCache(
    "skillizee",
    "scrape:bad",
    async () => ({ ok: true, needsManualInput: true, posts: [] }),
    { ttlMs: 60_000, storage }
  );
  assert.equal(readMetaCache("skillizee", "scrape:bad", { storage }), null);

  // Concurrent calls share one fetcher
  let slowCalls = 0;
  const slowFetcher = async () => {
    slowCalls += 1;
    await new Promise((r) => setTimeout(r, 15));
    return { ok: true, posts: [42] };
  };
  const [a, b] = await Promise.all([
    fetchWithMetaCache("skillizee", "scrape:concurrent", slowFetcher, { storage }),
    fetchWithMetaCache("skillizee", "scrape:concurrent", slowFetcher, { storage }),
  ]);
  assert.equal(slowCalls, 1);
  assert.deepEqual(a.data, b.data);
});

test("clearMetaCache wipes only the targeted account", () => {
  const storage = makeStorage();
  clearMetaCache("skillizee", null, { storage });
  clearMetaCache("ccis", null, { storage });

  writeMetaCache("skillizee", "status", { ok: true, connected: true }, { storage });
  writeMetaCache("ccis", "status", { ok: true, connected: false }, { storage });

  clearMetaCache("skillizee", null, { storage });
  assert.equal(readMetaCache("skillizee", "status", { storage }), null);
  assert.equal(readMetaCache("ccis", "status", { storage }).data.connected, false);
});

test("formatCacheAge formats relative timestamps", () => {
  const now = 1_700_000_000_000;
  assert.equal(formatCacheAge(now - 20_000, now), "just now");
  assert.equal(formatCacheAge(now - 5 * 60_000, now), "5m ago");
  assert.equal(formatCacheAge(now - 3 * 3600_000, now), "3h ago");
  assert.equal(formatCacheAge(null, now), "");
});
