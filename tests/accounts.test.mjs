import { test } from "node:test";
import assert from "node:assert/strict";
import { parseAccountId, resolveAccountId, assertAccountId, getAccountById } from "../src/lib/accounts.js";

test("parseAccountId accepts only known account ids", () => {
  assert.equal(parseAccountId("skillizee"), "skillizee");
  assert.equal(parseAccountId("ccis"), "ccis");
  for (const bad of [undefined, null, "", "CCIS", "toString", "constructor", "__proto__", 1, {}]) {
    assert.equal(parseAccountId(bad), null, String(bad));
  }
});

test("resolveAccountId still falls back for OAuth state parsing", () => {
  assert.equal(resolveAccountId("ccis"), "ccis");
  assert.equal(resolveAccountId("toString"), "skillizee");
  assert.equal(resolveAccountId(undefined), "skillizee");
});

test("assertAccountId throws on a dropped or unknown account", () => {
  assert.equal(assertAccountId("ccis"), "ccis");
  assert.throws(() => assertAccountId(undefined, "graphRequest"), /graphRequest: accountId is required/);
  assert.throws(() => assertAccountId("hasOwnProperty"), /accountId is required/);
});

test("getAccountById does not resolve prototype keys", () => {
  assert.equal(getAccountById("toString").id, "skillizee");
  assert.equal(getAccountById("ccis").id, "ccis");
});
