/**
 * Shared report links, one Firestore document per link (`report_shares`).
 * The random token is the document id; deleting the document turns the link off.
 */
import crypto from "node:crypto";
import { getFirestore } from "./meta/analytics-store";

const COLLECTION = "report_shares";
// Development without Firestore. On globalThis so every route sees one copy.
const memoryShares = globalThis.__skzReportShares || (globalThis.__skzReportShares = new Map());

export async function createShare({ name, brandKeys, platforms, expiresAt }, createdBy, now = new Date()) {
  const token = crypto.randomBytes(24).toString("base64url"); // 32 characters
  const share = { token, name, brandKeys, platforms, expiresAt, createdBy, createdAt: now.toISOString() };
  const db = await getFirestore();
  if (db) await db.collection(COLLECTION).doc(token).create(share);
  else memoryShares.set(token, share);
  return share;
}

export async function getShare(token) {
  const db = await getFirestore();
  if (!db) return memoryShares.get(token) || null;
  const snap = await db.collection(COLLECTION).doc(token).get();
  return snap.exists ? snap.data() : null;
}

export async function listShares() {
  const db = await getFirestore();
  const shares = db ? (await db.collection(COLLECTION).get()).docs.map((d) => d.data()) : [...memoryShares.values()];
  return shares.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export async function deleteShare(token) {
  const db = await getFirestore();
  if (db) await db.collection(COLLECTION).doc(token).delete();
  else memoryShares.delete(token);
}
