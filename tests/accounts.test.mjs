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

import { test as dynTest } from "node:test";
import dynAssert from "node:assert/strict";
import * as accountsMod from "../src/lib/accounts.js";

dynTest("ACCOUNT_COLOR_PRESETS and normalizeAccountEntry build valid UI presets", () => {
  dynAssert.ok(accountsMod.ACCOUNT_COLOR_PRESETS.indigo);
  dynAssert.ok(accountsMod.ACCOUNT_COLOR_PRESETS.emerald);
  const entry = accountsMod.normalizeAccountEntry({
    id: "Acme-Academy",
    name: "Acme Academy",
    accentColor: "emerald",
    youtubeChannel: "@Acme",
  });
  dynAssert.equal(entry.id, "acme-academy");
  dynAssert.equal(entry.accentColor, "emerald");
  dynAssert.equal(entry.youtubeChannel, "@Acme");
  dynAssert.equal(entry.builtin, false);
  dynAssert.ok(entry.ui?.switcher?.includes("emerald"));
});

dynTest("normalizeAccountEntry & parseAccountId reject prototype-polluting keys", () => {
  for (const bad of ["__proto__", "constructor", "prototype", ""]) {
    dynAssert.equal(accountsMod.normalizeAccountEntry({ id: bad, name: "Bad" }), null);
    dynAssert.equal(accountsMod.parseAccountId(bad), null);
  }
});

dynTest("registerDynamicAccounts exposes dynamic accounts via getAllAccounts & parseAccountId", () => {
  accountsMod.registerDynamicAccounts(
    [{ id: "dyn_brand", name: "Dyn Brand", accentColor: "purple" }],
    { replace: true }
  );
  const all = accountsMod.getAllAccounts();
  dynAssert.ok(all.skillizee);
  dynAssert.ok(all.dyn_brand);
  dynAssert.equal(accountsMod.parseAccountId("dyn_brand"), "dyn_brand");

  // Clean up dynamic registry so built-in defaults stay predictable
  accountsMod.registerDynamicAccounts([], { replace: true });
  dynAssert.equal(accountsMod.parseAccountId("dyn_brand"), null);
});

dynTest("the CCIS targets tick is saved, kept when a save leaves it out, and can be cleared", async () => {
  // In memory only: never reach a real Firestore from a test.
  for (const k of ["FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"]) delete process.env[k];
  const { saveDynamicAccount, deleteDynamicAccount } = await import("../src/lib/meta/account-store.js");
  const base = { id: "tick-test", name: "Tick Test" };
  dynAssert.equal((await saveDynamicAccount(base)).ccisInstagramTargets, false);
  dynAssert.equal((await saveDynamicAccount({ ...base, ccisInstagramTargets: true })).ccisInstagramTargets, true);
  dynAssert.equal((await saveDynamicAccount(base)).ccisInstagramTargets, true);
  dynAssert.equal((await saveDynamicAccount({ ...base, ccisInstagramTargets: false })).ccisInstagramTargets, false);
  await deleteDynamicAccount("tick-test");
});
