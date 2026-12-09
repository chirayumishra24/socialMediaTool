import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mergeWorkflowItems,
  shouldAcceptWrite,
  itemsToPrune,
  isValidItemId,
  isValidKind,
  tombstone,
  TOMBSTONE_TTL_MS,
} from "../src/lib/workflow-merge.js";

const at = (iso) => `2026-12-0${iso}T10:00:00.000Z`;
const item = (id, updated, extra = {}) => ({ id, savedAt: at(1), updatedAt: at(updated), ...extra });

test("server copy wins unless the local edit is newer", () => {
  const local = [item("a", 3, { status: "approved" }), item("b", 2, { status: "pending" })];
  const server = [item("a", 2, { status: "pending" }), item("b", 4, { status: "approved" })];
  const { items, upload } = mergeWorkflowItems(local, server);
  assert.equal(items.find((i) => i.id === "a").status, "approved", "newer local edit kept");
  assert.equal(items.find((i) => i.id === "b").status, "approved", "newer server edit applied");
  assert.deepEqual(upload.map((i) => i.id), ["a"]);
});

test("ties go to the server and are not re-uploaded", () => {
  const { items, upload } = mergeWorkflowItems([item("a", 2, { v: "local" })], [item("a", 2, { v: "server" })]);
  assert.equal(items[0].v, "server");
  assert.equal(upload.length, 0);
});

test("browser-only items are uploaded (first sync migrates existing work)", () => {
  const { items, upload } = mergeWorkflowItems([item("old", 1)], []);
  assert.deepEqual(items.map((i) => i.id), ["old"]);
  assert.deepEqual(upload.map((i) => i.id), ["old"]);
});

test("a newer tombstone removes the item and stops a stale browser resurrecting it", () => {
  const server = [{ ...tombstone("x", new Date(at(5))) }];
  const { items, upload } = mergeWorkflowItems([item("x", 3)], server);
  assert.equal(items.length, 0);
  assert.equal(upload.length, 0);
});

test("an edit made after the delete wins over the tombstone", () => {
  const server = [{ ...tombstone("x", new Date(at(3))) }];
  const { items, upload } = mergeWorkflowItems([item("x", 5)], server);
  assert.deepEqual(items.map((i) => i.id), ["x"]);
  assert.deepEqual(upload.map((i) => i.id), ["x"]);
});

test("a pending local delete beats an older server copy and is sent, not shown", () => {
  const local = [tombstone("x", new Date(at(5)))];
  const { items, upload } = mergeWorkflowItems(local, [item("x", 3)]);
  assert.equal(items.length, 0);
  assert.deepEqual(upload.map((i) => [i.id, i.deleted]), [["x", true]]);
});

test("merged list is newest-first and capped; invalid ids are dropped", () => {
  const local = [
    { id: "n1", savedAt: at(1), updatedAt: at(1) },
    { id: "n3", savedAt: at(3), updatedAt: at(3) },
    { id: "bad/id", savedAt: at(9), updatedAt: at(9) },
  ];
  const server = [{ id: "n2", savedAt: at(2), updatedAt: at(2) }];
  const { items } = mergeWorkflowItems(local, server, 2);
  assert.deepEqual(items.map((i) => i.id), ["n3", "n2"]);
});

test("shouldAcceptWrite refuses writes older than what is stored", () => {
  assert.equal(shouldAcceptWrite(null, item("a", 1)), true);
  assert.equal(shouldAcceptWrite(item("a", 2), item("a", 3)), true);
  assert.equal(shouldAcceptWrite(item("a", 2), item("a", 2)), true, "same timestamp: idempotent retry");
  assert.equal(shouldAcceptWrite(item("a", 3), item("a", 2)), false);
});

test("itemsToPrune drops live items over the cap and expired tombstones", () => {
  const now = Date.parse(at(9));
  const items = [
    { id: "keep", savedAt: at(5), updatedAt: at(5) },
    { id: "drop", savedAt: at(1), updatedAt: at(1) },
    { id: "freshTomb", deleted: true, updatedAt: at(8) },
    { id: "oldTomb", deleted: true, updatedAt: new Date(now - TOMBSTONE_TTL_MS - 1).toISOString() },
  ];
  assert.deepEqual(itemsToPrune(items, 1, now).sort(), ["drop", "oldTomb"]);
});

test("id and kind validation", () => {
  for (const ok of ["1765270000000-abc123", "strategy_1765270000000", "a.b-c_d"]) assert.ok(isValidItemId(ok), ok);
  for (const bad of ["", "a/b", "x".repeat(121), null, 5, "../x"]) assert.ok(!isValidItemId(bad), String(bad));
  assert.ok(isValidKind("content"));
  assert.ok(!isValidKind("constructor"));
  assert.ok(!isValidKind("users"));
});
