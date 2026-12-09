/**
 * Skilizee — Shared Workflow Store (server)
 *
 * Firestore persistence for the team's workflow items: research, scripts and
 * their approval status, Instagram analyses, saved strategies. Browsers keep a
 * localStorage cache and sync through /api/workflow (src/lib/workflow-sync.js).
 *
 * One collection, `workflow_items`. Document id `<accountId>__<kind>__<itemId>`
 * so a list is a document-id range scan — no composite index, ascending
 * __name__ only (see the Firestore constraints in the social-media skill).
 *
 * No in-memory fallback: a per-instance copy would look shared while being
 * invisible to everyone else. Without Firestore this throws
 * WorkflowStorageUnavailable and the browser keeps working locally, saying so.
 */

import { assertAccountId } from "./accounts";
import {
  WORKFLOW_KINDS,
  MAX_ITEM_BYTES,
  isValidKind,
  isValidItemId,
  shouldAcceptWrite,
  itemsToPrune,
} from "./workflow-merge";

const COLLECTION = "workflow_items";
const MAX_ITEMS_PER_WRITE = 100;

export class WorkflowStorageUnavailable extends Error {
  constructor() {
    super("Shared storage is not configured (Firestore credentials missing). Work is saved in this browser only.");
    this.code = "shared_storage_unavailable";
  }
}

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
    const app = apps.length > 0 ? getApp() : initializeApp({
      credential: cert({ projectId, clientEmail, privateKey: privateKey.replace(/\\n/g, "\n") }),
    });
    firestoreDb = getFs(app);
    return firestoreDb;
  } catch {
    return null;
  }
}

async function requireDb() {
  const db = await getFirestore();
  if (!db) throw new WorkflowStorageUnavailable();
  return db;
}

const docPrefix = (accountId, kind) => `${accountId}__${kind}__`;
const docId = (accountId, kind, id) => `${docPrefix(accountId, kind)}${id}`;

async function listKind(db, accountId, kind) {
  const { FieldPath } = await import("firebase-admin/firestore");
  const prefix = docPrefix(accountId, kind);
  const snap = await db
    .collection(COLLECTION)
    .orderBy(FieldPath.documentId())
    .startAt(prefix)
    .endAt(`${prefix}`)
    .get();
  const items = snap.docs.map((d) => d.data().item).filter(Boolean);

  // Keep the collection bounded: over-cap items and expired tombstones go.
  const prune = itemsToPrune(items, WORKFLOW_KINDS[kind].cap);
  if (prune.length) {
    const batch = db.batch();
    for (const id of prune) batch.delete(db.collection(COLLECTION).doc(docId(accountId, kind, id)));
    await batch.commit().catch((err) => console.warn(`[Workflow] [${accountId}] Prune of ${kind} failed: ${err.message}`));
  }
  const pruned = new Set(prune);
  return items.filter((i) => !pruned.has(i.id));
}

/**
 * Every shared item for an account, tombstones included (the browser needs them).
 * @returns {Promise<Record<string, object[]>>} keyed by kind
 */
export async function listWorkflow(accountId) {
  assertAccountId(accountId, "listWorkflow");
  const db = await requireDb();
  const kinds = Object.keys(WORKFLOW_KINDS);
  const lists = await Promise.all(kinds.map((kind) => listKind(db, accountId, kind)));
  return Object.fromEntries(kinds.map((kind, i) => [kind, lists[i]]));
}

/**
 * Write items of one kind. Each item is accepted only if it is at least as new
 * as the stored copy; an older write comes back as a conflict carrying the
 * stored version, which the browser then adopts.
 *
 * @param {object[]} items — items or tombstones, each with an id and updatedAt
 * @param {string} userEmail — recorded as updatedBy
 * @returns {Promise<{ saved: string[], conflicts: object[], rejected: { id: string, error: string }[] }>}
 */
export async function upsertWorkflowItems(accountId, kind, items, userEmail) {
  assertAccountId(accountId, "upsertWorkflowItems");
  if (!isValidKind(kind)) throw new Error(`Unknown workflow kind "${kind}"`);
  if (!Array.isArray(items) || items.length === 0) return { saved: [], conflicts: [], rejected: [] };
  if (items.length > MAX_ITEMS_PER_WRITE) throw new Error(`At most ${MAX_ITEMS_PER_WRITE} items per request`);

  const rejected = [];
  const valid = [];
  for (const raw of items) {
    const id = raw?.id;
    if (!isValidItemId(id)) {
      rejected.push({ id: String(id ?? ""), error: "Invalid item id" });
      continue;
    }
    if (!Number.isFinite(Date.parse(raw.updatedAt || ""))) {
      rejected.push({ id, error: "updatedAt is required" });
      continue;
    }
    // Firestore rejects undefined; a JSON round-trip also drops functions and the like.
    const item = JSON.parse(JSON.stringify({ ...raw, updatedBy: userEmail || null }));
    const bytes = Buffer.byteLength(JSON.stringify(item), "utf8");
    if (bytes > MAX_ITEM_BYTES) {
      rejected.push({ id, error: `Too large to share (${Math.round(bytes / 1024)} KB; limit ${Math.round(MAX_ITEM_BYTES / 1024)} KB). Kept in this browser only.` });
      continue;
    }
    valid.push(item);
  }

  const db = await requireDb();
  const refs = valid.map((item) => db.collection(COLLECTION).doc(docId(accountId, kind, item.id)));

  return db.runTransaction(async (tx) => {
    const snaps = refs.length ? await tx.getAll(...refs) : [];
    const saved = [];
    const conflicts = [];
    snaps.forEach((snap, i) => {
      const incoming = valid[i];
      const existing = snap.exists ? snap.data().item : null;
      if (shouldAcceptWrite(existing, incoming)) {
        tx.set(refs[i], { accountId, kind, item: incoming, updatedAt: incoming.updatedAt });
        saved.push(incoming.id);
      } else {
        conflicts.push(existing);
      }
    });
    return { saved, conflicts, rejected };
  });
}
