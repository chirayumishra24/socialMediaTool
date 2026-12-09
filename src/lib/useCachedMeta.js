"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import {
  DEFAULT_META_CACHE_TTL_MS,
  META_CACHE_EVENT,
  defaultShouldCache,
  fetchWithMetaCache,
  readMetaCache,
} from "./meta-cache";

/**
 * Stale-while-revalidate hook backed by memory + account-prefixed localStorage.
 * Keyed by `accountId` + `cacheKey` so account switches never bleed prior state.
 */
export function useCachedMeta({
  accountId,
  cacheKey,
  fetcher,
  ttlMs = DEFAULT_META_CACHE_TTL_MS,
  enabled = true,
  shouldCache = defaultShouldCache,
}) {
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const shouldCacheRef = useRef(shouldCache);
  shouldCacheRef.current = shouldCache;

  const fullKey = accountId && cacheKey ? `${accountId}::${cacheKey}` : "";

  const [state, setState] = useState(() => {
    if (!enabled || !accountId || !cacheKey) {
      return { fullKey, data: null, error: null, fetchedAt: null, settled: !enabled };
    }
    const cached = readMetaCache(accountId, cacheKey, { ttlMs });
    return {
      fullKey,
      data: cached ? cached.data : null,
      error: null,
      fetchedAt: cached ? cached.fetchedAt : null,
      settled: Boolean(cached?.isFresh),
    };
  });
  const [refreshing, setRefreshing] = useState(false);

  const runFetch = useCallback(
    async (force = false, signal) => {
      if (!enabled || !accountId || !cacheKey) return;
      if (force) setRefreshing(true);
      try {
        const res = await fetchWithMetaCache(
          accountId,
          cacheKey,
          (isForced) => fetcherRef.current(isForced, signal),
          {
            ttlMs,
            force,
            shouldCache: (d) => shouldCacheRef.current(d),
          }
        );
        if (signal?.aborted) return;
        setState({
          fullKey,
          data: res.data,
          error: null,
          fetchedAt: res.fetchedAt,
          settled: true,
        });
      } catch (err) {
        if (signal?.aborted || err?.name === "AbortError") return;
        setState((prev) => ({
          fullKey,
          data: prev.fullKey === fullKey ? prev.data : null,
          error: err?.message || "Request failed",
          fetchedAt: prev.fullKey === fullKey ? prev.fetchedAt : null,
          settled: true,
        }));
      } finally {
        if (!signal?.aborted) setRefreshing(false);
      }
    },
    [enabled, accountId, cacheKey, fullKey, ttlMs]
  );

  useEffect(() => {
    if (!enabled || !accountId || !cacheKey) return;

    const cached = readMetaCache(accountId, cacheKey, { ttlMs });
    if (cached) {
      setState({
        fullKey,
        data: cached.data,
        error: null,
        fetchedAt: cached.fetchedAt,
        settled: true,
      });
      if (cached.isFresh) return;
    } else {
      setState({ fullKey, data: null, error: null, fetchedAt: null, settled: false });
    }

    const controller = new AbortController();
    if (cached) setRefreshing(true);
    runFetch(false, controller.signal);
    return () => controller.abort();
  }, [enabled, accountId, cacheKey, fullKey, ttlMs, runFetch]);

  // Sync automatically if another mounted view updates/clears the same cache key.
  useEffect(() => {
    if (!enabled || !accountId || !cacheKey || typeof window === "undefined") return;
    const onCacheChange = (ev) => {
      const detail = ev?.detail;
      if (!detail || detail.accountId !== accountId) return;
      if (detail.key && detail.key !== cacheKey) return;
      const latest = readMetaCache(accountId, cacheKey, { ttlMs });
      if (latest) {
        setState({
          fullKey,
          data: latest.data,
          error: null,
          fetchedAt: latest.fetchedAt,
          settled: true,
        });
      }
    };
    window.addEventListener(META_CACHE_EVENT, onCacheChange);
    return () => window.removeEventListener(META_CACHE_EVENT, onCacheChange);
  }, [enabled, accountId, cacheKey, fullKey, ttlMs]);

  const refresh = useCallback(() => runFetch(true), [runFetch]);

  const isCurrent = state.fullKey === fullKey;
  const data = isCurrent ? state.data : null;
  const error = isCurrent ? state.error : null;
  const fetchedAt = isCurrent ? state.fetchedAt : null;
  const loading = Boolean(enabled) && (!isCurrent || (!state.settled && data === null));

  return { data, error, loading, refreshing, fetchedAt, refresh };
}
