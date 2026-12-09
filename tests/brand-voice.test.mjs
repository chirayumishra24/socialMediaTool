import { test } from "node:test";
import assert from "node:assert/strict";
import { buildBrandContext } from "../src/lib/ai/brand-voice.js";
import { ACCOUNTS } from "../src/lib/accounts.js";

test("missing or empty brand is labelled NOT CONFIGURED", () => {
  for (const brand of [null, undefined, {}, { tone: null, audience: null, values: null, avoidWords: null }]) {
    const out = buildBrandContext(brand);
    assert.match(out, /NOT CONFIGURED/);
    assert.match(out, /do not invent brand claims/);
  }
});

test("partially configured brand labels each gap instead of N/A", () => {
  const out = buildBrandContext({ audience: "Students", values: "Skills", tone: null, avoidWords: null });
  assert.match(out, /Audience: Students/);
  assert.match(out, /Tone: not configured/);
  assert.doesNotMatch(out, /N\/A|NOT CONFIGURED/);
});

test("every account declares a brand object; CCIS is unconfigured", () => {
  for (const acct of Object.values(ACCOUNTS)) assert.equal(typeof acct.brand, "object");
  assert.match(buildBrandContext(ACCOUNTS.ccis.brand), /NOT CONFIGURED/);
  assert.match(buildBrandContext(ACCOUNTS.skillizee.brand), /Audience: High school students/);
});
