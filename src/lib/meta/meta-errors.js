/**
 * Plain-language explanations for Meta Graph API failures.
 *
 * Pure (no I/O) so the server can attach explanations to API payloads and the
 * UI can render them. Accepts an Error thrown by graphRequest (which carries
 * `metaCode`) or a raw Graph `error` object ({ code, message }).
 */

const TOKEN_CODES = new Set([102, 190]);
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80001, 80002]);

const KINDS = {
  permission: {
    message: "Meta refused this data (permission).",
    fix:
      "Make sure the Instagram account is fully linked to the Facebook Page (no 'Review account connection' warning under Page → Settings → Linked accounts) and the token includes instagram_manage_insights. Then save a fresh token under Admin → Edit / Connect.",
  },
  token: {
    message: "The Meta access token has expired or is invalid.",
    fix: "Generate a new token, extend it in the Access Token Debugger and save it under Admin → Edit / Connect.",
  },
  rate_limit: {
    message: "Meta's rate limit was reached.",
    fix: "Wait up to an hour, then press Sync again.",
  },
  unsupported: {
    message: "Meta doesn't provide this metric for this account.",
    fix: "Nothing to fix in the tool: some metrics need a Business account or more followers.",
  },
  config: {
    message: "Meta app credentials are missing for this account.",
    fix: "Add the account's Meta app ID and secret in the deployment config or under Admin → Edit / Connect.",
  },
  not_connected: {
    message: "This account isn't connected to Meta.",
    fix: "Connect it under Admin → Brand Accounts → Edit / Connect.",
  },
};

/** @returns {{ kind: string, code: number|null, message: string, detail: string, fix: string|null }} */
export function classifyMetaError(input) {
  const detail = String(input?.message || input || "").trim();
  const rawCode = input?.metaCode ?? input?.code;
  const code = Number.isFinite(Number(rawCode)) && rawCode !== null && rawCode !== "" ? Number(rawCode) : null;

  let kind = "unknown";
  if (/Missing Meta configuration/i.test(detail)) kind = "config";
  else if (/No valid Meta access token|No Instagram account connected/i.test(detail)) kind = "not_connected";
  else if (TOKEN_CODES.has(code) || /session has expired|error validating access token/i.test(detail)) kind = "token";
  else if (RATE_LIMIT_CODES.has(code) || /rate limit|request limit/i.test(detail)) kind = "rate_limit";
  else if (code === 10 || (code >= 200 && code < 300) || /does not have permission/i.test(detail)) kind = "permission";
  else if (code === 100) kind = "unsupported";

  const known = KINDS[kind];
  return {
    kind,
    code,
    message: known ? known.message : detail || "Meta request failed.",
    detail,
    fix: known ? known.fix : null,
  };
}

/**
 * The first explained failure among `metrics` in an overview payload, or why
 * the overview isn't connected at all. Null when nothing failed.
 */
export function firstMetricIssue(overview, metrics = []) {
  if (!overview) return null;
  if (overview.connected === false) {
    return overview.reason ? { kind: "not_connected", message: overview.reason, fix: null } : null;
  }
  for (const m of metrics) {
    const issue = overview.metricErrors?.[m];
    if (issue) return issue;
  }
  return null;
}
