/**
 * Shared-workflow merge rules — pure functions, no I/O.
 *
 * The team's workflow items (research, scripts and their approval status,
 * Instagram analyses, saved strategies) live in Firestore and are cached in
 * each browser's localStorage. These rules decide what wins when the two
 * disagree. Used by the browser sync (src/lib/workflow-sync.js) and the server
 * store (src/lib/workflow-store.js), and tested directly with node:test.
 *
 * Rules:
 * - Newest `updatedAt` wins, per item. Ties go to the server copy.
 * - A delete is a tombstone `{ id, deleted: true, updatedAt }`. It beats any
 *   older copy, so a stale browser cannot resurrect a deleted item.
 * - An item only in the browser (written before sharing existed, or while
 *   offline) is uploaded, unless a newer tombstone says it was deleted.
 */

/** Kinds of shared item, with the number each account keeps (newest first). */
export const WORKFLOW_KINDS = {
  research: { cap: 50 },
  content: { cap: 100 },
  analysis: { cap: 20 },
  strategy: { cap: 30 },
};

/** Tombstones are kept this long — longer than any browser plausibly stays offline. */
export const TOMBSTONE_TTL_MS = 60 * 24 * 60 * 60 * 1000;

/** Firestore's document limit is 1 MiB; leave room for the envelope. */
export const MAX_ITEM_BYTES = 900 * 1024;

const ID_PATTERN = /^[A-Za-z0-9_.-]{1,120}$/;

export function isValidKind(kind) {
  return Object.hasOwn(WORKFLOW_KINDS, kind);
}

/** Item ids become part of a Firestore document id, so keep them to a safe alphabet. */
export function isValidItemId(id) {
  return typeof id === "string" && ID_PATTERN.test(id);
}

function time(item) {
  const t = Date.parse(item?.updatedAt || item?.savedAt || "");
  return Number.isFinite(t) ? t : 0;
}

/** Is `a` strictly newer than `b`? */
export function isNewer(a, b) {
  return time(a) > time(b);
}

/** Newest first, by savedAt (creation), falling back to updatedAt. */
function bySavedDesc(a, b) {
  const sa = Date.parse(a.savedAt || a.updatedAt || "") || 0;
  const sb = Date.parse(b.savedAt || b.updatedAt || "") || 0;
  return sb - sa;
}

/**
 * Merge the browser's cached list with the server's.
 *
 * @param {object[]} local — items in localStorage, plus tombstones for deletes not yet sent
 * @param {object[]} server — items from the server, tombstones included
 * @param {number} cap — how many live items to keep
 * @returns {{ items: object[], upload: object[] }}
 *   items: the merged live list for localStorage, newest first, capped;
 *   upload: local items the server lacks or holds an older copy of.
 */
export function mergeWorkflowItems(local = [], server = [], cap = Infinity) {
  const serverById = new Map();
  for (const s of Array.isArray(server) ? server : []) {
    if (s && isValidItemId(s.id)) serverById.set(s.id, s);
  }

  const merged = new Map();
  const upload = [];

  for (const l of Array.isArray(local) ? local : []) {
    if (!l || !isValidItemId(l.id)) continue;
    const s = serverById.get(l.id);
    if (!s) {
      merged.set(l.id, l);
      upload.push(l);
    } else if (isNewer(l, s)) {
      // Our edit is newer than the server's copy (or its tombstone): keep it and send it.
      merged.set(l.id, l);
      upload.push(l);
    }
    // Otherwise the server copy wins; it is applied below.
  }

  for (const [id, s] of serverById) {
    if (merged.has(id)) continue;
    if (!s.deleted) merged.set(id, s);
  }

  // Local tombstones (deletes still waiting to be sent) take part in the merge
  // above but never appear in the list.
  const items = [...merged.values()].filter((i) => !i.deleted).sort(bySavedDesc);
  return { items: Number.isFinite(cap) ? items.slice(0, cap) : items, upload };
}

/**
 * Should an incoming write replace what the server holds?
 * Older writes are refused, so a slow or stale client cannot undo a newer edit.
 */
export function shouldAcceptWrite(existing, incoming) {
  if (!existing) return true;
  return !isNewer(existing, incoming);
}

/**
 * Which stored items to delete when listing: live items beyond the cap
 * (oldest first) and tombstones past their TTL.
 * @returns {string[]} ids to delete
 */
export function itemsToPrune(items = [], cap = Infinity, now = Date.now()) {
  const live = items.filter((i) => !i.deleted).sort(bySavedDesc);
  const overCap = Number.isFinite(cap) ? live.slice(cap).map((i) => i.id) : [];
  const expired = items.filter((i) => i.deleted && now - time(i) > TOMBSTONE_TTL_MS).map((i) => i.id);
  return [...overCap, ...expired];
}

/** A tombstone for a deleted item. */
export function tombstone(id, now = new Date()) {
  return { id, deleted: true, updatedAt: now.toISOString() };
}
