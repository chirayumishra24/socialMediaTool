"use client";

/**
 * Skilizee — Shared Workflow Sync (browser)
 *
 * Keeps each browser's localStorage cache of workflow items (research, scripts
 * and approvals, analyses, saved strategies) in step with the shared Firestore
 * copy behind /api/workflow.
 *
 * - push: the outbox written by src/lib/storage.js is sent in chunks; the
 *   server refuses writes older than what it holds and returns its copy, which
 *   is adopted locally.
 * - pull: on start, when the window regains focus, and every 60s. The merge
 *   (src/lib/workflow-merge.js) is newest-edit-wins with tombstones, and the
 *   first pull uploads anything that so far only existed in this browser.
 *
 * Status is published per account so the header can say whether work is
 * shared, still sending, or saved on this device only.
 */

import { useEffect, useSyncExternalStore } from "react";
import { WORKFLOW_KINDS, mergeWorkflowItems } from "./workflow-merge";
import {
  WORKFLOW_WRITE_EVENT,
  readWorkflowList,
  writeWorkflowList,
  readOutbox,
  writeOutbox,
} from "./storage";

const PULL_INTERVAL_MS = 60_000;
const PUSH_DEBOUNCE_MS = 800;
// Stay well under Vercel's 4.5 MB request limit and the route's 100-item cap.
const CHUNK_BYTES = 2_500_000;
const CHUNK_ITEMS = 100;

// ─── Status store ──────────────────────────────────────────────

/** @typedef {{ state: "idle"|"syncing"|"synced"|"local-only"|"error", error: string|null, pending: number, lastSyncedAt: string|null, rejected: string[] }} SyncStatus */
const IDLE = Object.freeze({ state: "idle", error: null, pending: 0, lastSyncedAt: null, rejected: [] });
const statusByAccount = {};
const listeners = new Set();

function setStatus(accountId, patch) {
  statusByAccount[accountId] = { ...(statusByAccount[accountId] || IDLE), ...patch };
  for (const l of listeners) l();
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** @returns {SyncStatus} */
export function useWorkflowSyncStatus(accountId) {
  return useSyncExternalStore(subscribe, () => statusByAccount[accountId] || IDLE, () => IDLE);
}

// ─── Push ──────────────────────────────────────────────────────

function chunk(items) {
  const chunks = [];
  let current = [];
  let bytes = 0;
  for (const item of items) {
    const size = JSON.stringify(item).length;
    if (current.length && (current.length >= CHUNK_ITEMS || bytes + size > CHUNK_BYTES)) {
      chunks.push(current);
      current = [];
      bytes = 0;
    }
    current.push(item);
    bytes += size;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/** Remove sent entries from the outbox — but only the exact version sent, not a newer edit made meanwhile. */
function dropFromOutbox(prefix, kind, items) {
  const sent = new Map(items.map((i) => [i.id, i.updatedAt]));
  writeOutbox(prefix, readOutbox(prefix).filter((e) => !(e.kind === kind && sent.get(e.item?.id) === e.item?.updatedAt)));
}

/** Adopt the server's newer copies of items we tried to overwrite. */
function adoptConflicts(prefix, kind, conflicts) {
  if (!conflicts?.length) return;
  const byId = new Map(conflicts.filter(Boolean).map((c) => [c.id, c]));
  const list = readWorkflowList(prefix, kind)
    .map((i) => byId.get(i.id) || i)
    .filter((i) => !i.deleted);
  for (const c of byId.values()) if (!c.deleted && !list.some((i) => i.id === c.id)) list.unshift(c);
  writeWorkflowList(prefix, kind, list);
}

class LocalOnly extends Error {}

async function push(account) {
  const prefix = account.storagePrefix;
  const outbox = readOutbox(prefix);
  const rejected = [];
  for (const kind of Object.keys(WORKFLOW_KINDS)) {
    const items = outbox.filter((e) => e.kind === kind).map((e) => e.item);
    for (const part of chunk(items)) {
      const res = await fetch("/api/workflow", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: account.id, kind, items: part }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 503 && data.code === "shared_storage_unavailable") throw new LocalOnly(data.error);
      if (!res.ok || !data.ok) throw new Error(data.error || `Sync failed (HTTP ${res.status})`);
      adoptConflicts(prefix, kind, data.conflicts);
      // Rejected items (too large, bad id) will never be accepted — stop retrying them.
      for (const r of data.rejected || []) rejected.push(`${kind} ${r.id}: ${r.error}`);
      dropFromOutbox(prefix, kind, part);
    }
  }
  return rejected;
}

// ─── Pull ──────────────────────────────────────────────────────

async function pull(account) {
  const prefix = account.storagePrefix;
  const res = await fetch(`/api/workflow?accountId=${encodeURIComponent(account.id)}`, { cache: "no-store" });
  const data = await res.json().catch(() => ({}));
  if (res.status === 503 && data.code === "shared_storage_unavailable") throw new LocalOnly(data.error);
  if (!res.ok || !data.ok) throw new Error(data.error || `Sync failed (HTTP ${res.status})`);

  const outbox = readOutbox(prefix);
  const queued = new Set(outbox.map((e) => `${e.kind}:${e.item?.id}`));
  const additions = [];

  for (const [kind, { cap }] of Object.entries(WORKFLOW_KINDS)) {
    // Pending deletes take part in the merge so the server copy can't bring them back.
    const pendingDeletes = outbox.filter((e) => e.kind === kind && e.item?.deleted).map((e) => e.item);
    const local = [...readWorkflowList(prefix, kind), ...pendingDeletes];
    const { items, upload } = mergeWorkflowItems(local, data.kinds?.[kind] || [], cap);
    writeWorkflowList(prefix, kind, items);
    for (const item of upload) {
      if (!queued.has(`${kind}:${item.id}`)) additions.push({ kind, item });
    }
  }

  if (additions.length) writeOutbox(prefix, [...outbox, ...additions]);
}

// ─── Orchestration ─────────────────────────────────────────────

const running = {};

/** Pull then push for one account. Calls for the same account are serialized. */
export function syncWorkflow(account, { pullFirst = true } = {}) {
  const id = account.id;
  const previous = running[id] || Promise.resolve();
  const next = previous.then(async () => {
    setStatus(id, { state: "syncing", pending: readOutbox(account.storagePrefix).length });
    try {
      if (pullFirst) await pull(account);
      const rejected = await push(account);
      setStatus(id, {
        state: "synced",
        error: null,
        pending: readOutbox(account.storagePrefix).length,
        lastSyncedAt: new Date().toISOString(),
        rejected,
      });
    } catch (err) {
      setStatus(id, {
        state: err instanceof LocalOnly ? "local-only" : "error",
        error: err.message,
        pending: readOutbox(account.storagePrefix).length,
      });
    }
  });
  running[id] = next;
  return next;
}

/**
 * Keep the active account's workflow in sync while the app is open.
 * Mount once, near the root.
 */
export function useWorkflowSync(account) {
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    let debounce = null;

    syncWorkflow(account);
    const onFocus = () => syncWorkflow(account);
    const onWrite = (e) => {
      if (e.detail?.prefix !== account.storagePrefix) return;
      setStatus(account.id, { pending: readOutbox(account.storagePrefix).length });
      clearTimeout(debounce);
      debounce = setTimeout(() => syncWorkflow(account, { pullFirst: false }), PUSH_DEBOUNCE_MS);
    };
    const interval = setInterval(() => {
      if (document.visibilityState === "visible") syncWorkflow(account);
    }, PULL_INTERVAL_MS);

    window.addEventListener("focus", onFocus);
    window.addEventListener(WORKFLOW_WRITE_EVENT, onWrite);
    return () => {
      clearTimeout(debounce);
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(WORKFLOW_WRITE_EVENT, onWrite);
    };
  }, [account]);
}
