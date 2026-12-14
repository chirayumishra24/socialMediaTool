import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyMetaError, firstMetricIssue } from "../src/lib/meta/meta-errors.js";
import {
  parseDebugToken,
  missingReadScopes,
  evaluateTokenCheck,
  evaluatePageLinkCheck,
  summarizeChecks,
} from "../src/lib/meta/connection-checks.js";

const NOW = Date.parse("2026-12-14T00:00:00Z");
const DAY = 86_400_000;

test("classifyMetaError explains the errors that broke CCIS in plain language", () => {
  const perm = classifyMetaError(Object.assign(new Error("(#10) Application does not have permission for this action"), { metaCode: 10 }));
  assert.equal(perm.kind, "permission");
  assert.match(perm.fix, /fully linked/i);

  assert.equal(classifyMetaError({ code: 190, message: "Error validating access token: Session has expired" }).kind, "token");
  assert.equal(classifyMetaError(new Error("Instagram API rate limit exceeded. Resets in 12 minutes.")).kind, "rate_limit");
  assert.equal(classifyMetaError({ code: 4, message: "Application request limit reached" }).kind, "rate_limit");
  assert.equal(classifyMetaError({ code: 100, message: "(#100) The value must be a valid insights metric" }).kind, "unsupported");
  assert.equal(classifyMetaError(new Error("Missing Meta configuration: CCIS_META_APP_ID")).kind, "config");
  assert.equal(classifyMetaError(new Error("No valid Meta access token for ccis.")).kind, "not_connected");

  const unknown = classifyMetaError(new Error("Something odd"));
  assert.equal(unknown.kind, "unknown");
  assert.equal(unknown.message, "Something odd");
});

test("firstMetricIssue reports the first failed metric, or why the overview is not connected", () => {
  const overview = { connected: true, metricErrors: { profile_views: { kind: "permission", message: "Meta refused", fix: "Relink" } } };
  assert.equal(firstMetricIssue(overview, ["views"]), null);
  assert.equal(firstMetricIssue(overview, ["views", "profile_views"]).message, "Meta refused");
  assert.equal(firstMetricIssue({ connected: false, reason: "No valid Meta access token" }, ["views"]).message, "No valid Meta access token");
  assert.equal(firstMetricIssue(null, ["views"]), null);
});

test("parseDebugToken reads expiry, scopes and validity from Meta's debug_token", () => {
  const info = parseDebugToken({
    data: {
      app_id: "1840",
      type: "USER",
      is_valid: true,
      expires_at: Math.floor((NOW + 60 * DAY) / 1000),
      data_access_expires_at: Math.floor((NOW + 90 * DAY) / 1000),
      scopes: ["instagram_basic", "pages_show_list"],
    },
  });
  assert.equal(info.isValid, true);
  assert.equal(info.neverExpires, false);
  assert.equal(info.expiresAt, new Date(NOW + 60 * DAY).toISOString());
  assert.deepEqual(info.scopes, ["instagram_basic", "pages_show_list"]);

  assert.equal(parseDebugToken({ data: { is_valid: true, expires_at: 0 } }).neverExpires, true);
  assert.equal(parseDebugToken({ data: { is_valid: true, expires_at: 0 } }).expiresAt, null);
  assert.equal(parseDebugToken({ data: { is_valid: false, error: { message: "Session has expired" } } }).error, "Session has expired");
  assert.equal(parseDebugToken({ error: { message: "bad" } }), null);
});

test("missingReadScopes lists the analytics permissions a token lacks", () => {
  assert.deepEqual(missingReadScopes(["instagram_basic", "pages_show_list"]), ["instagram_manage_insights", "pages_read_engagement"]);
  assert.deepEqual(
    missingReadScopes(["instagram_basic", "instagram_manage_insights", "pages_show_list", "pages_read_engagement"]),
    []
  );
});

test("evaluateTokenCheck passes, warns before expiry and fails when expired or invalid", () => {
  const base = { isValid: true, scopes: [] };
  assert.equal(evaluateTokenCheck({ ...base, expiresAt: new Date(NOW + 40 * DAY).toISOString() }, NOW).status, "pass");
  const soon = evaluateTokenCheck({ ...base, expiresAt: new Date(NOW + 5 * DAY).toISOString() }, NOW);
  assert.equal(soon.status, "warn");
  assert.match(soon.detail, /5 days/);
  assert.equal(evaluateTokenCheck({ ...base, neverExpires: true, expiresAt: null }, NOW).status, "pass");
  assert.equal(evaluateTokenCheck({ ...base, expiresAt: new Date(NOW - DAY).toISOString() }, NOW).status, "fail");
  assert.equal(evaluateTokenCheck({ isValid: false, error: "Session has expired" }, NOW).status, "fail");
  assert.equal(evaluateTokenCheck(null, NOW).status, "warn", "unknown expiry is a warning, not a pass");
});

test("evaluatePageLinkCheck catches a Page with no or a different Instagram account", () => {
  assert.equal(evaluatePageLinkCheck({ name: "CCIS", instagram_business_account: { id: "178" } }, "178").status, "pass");
  const missing = evaluatePageLinkCheck({ name: "CCIS" }, "178");
  assert.equal(missing.status, "fail");
  assert.match(missing.fix, /Review account connection|Linked accounts/);
  assert.equal(evaluatePageLinkCheck({ name: "CCIS", instagram_business_account: { id: "999" } }, "178").status, "fail");
});

test("summarizeChecks: any fail → fail, else any warn → warn, skips ignored", () => {
  assert.equal(summarizeChecks([{ status: "pass" }, { status: "skip" }]), "pass");
  assert.equal(summarizeChecks([{ status: "pass" }, { status: "warn" }]), "warn");
  assert.equal(summarizeChecks([{ status: "warn" }, { status: "fail" }]), "fail");
});
