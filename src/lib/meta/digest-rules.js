/**
 * Pure rules for the alert email and weekly report (no I/O, importable by tests).
 *
 * Inputs are what the tool already stores: the connection status, the daily
 * history series (history-utils.buildHistorySeries) and recent posts. Every
 * number in the report is measured; a window with missing days says how many
 * days it covers instead of pretending to be a full week.
 */

const DAY_MS = 86_400_000;

export const EXPIRY_ALERT_DAYS = 7;
/** A 7-day follower loss at least this large raises an alert… */
export const FOLLOWER_DROP_MIN = 10;
/** …or at least this share of followers, whichever is larger. */
export const FOLLOWER_DROP_PCT = 1;
export const OUTLIER_HIGH = 2;
export const OUTLIER_LOW = 0.5;
export const OUTLIER_MIN_BASELINE = 8;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const dateKey = (t) => new Date(t).toISOString().slice(0, 10);

function alert(account, severity, kind, message, fix = null) {
  return { accountId: account.id, accountName: account.name || account.id, severity, kind, message, fix };
}

/** Alerts from meta-auth getConnectionStatus(). */
export function tokenAlerts(account, status) {
  if (!status) return [];
  if (!status.connected) {
    return [alert(account, "high", "not_connected", "Instagram/Facebook is not connected.", "Admin → Brand Accounts → Edit / Connect.")];
  }
  if (status.tokenHealth === "expired") {
    return [alert(account, "high", "token_expired", "The Meta access token has expired — data has stopped updating.", "Generate a new token and save it in Admin → Edit / Connect.")];
  }
  if (status.tokenHealth === "expiring_soon" || (num(status.daysUntilExpiry) != null && status.daysUntilExpiry <= EXPIRY_ALERT_DAYS && status.daysUntilExpiry >= 0)) {
    return [
      alert(
        account,
        "medium",
        "token_expiring",
        `The Meta access token expires in ${status.daysUntilExpiry} day${status.daysUntilExpiry === 1 ? "" : "s"}.`,
        "Generate a new token and save it in Admin → Edit / Connect before it expires."
      ),
    ];
  }
  if (Array.isArray(status.missingScopes) && status.missingScopes.length) {
    return [alert(account, "medium", "missing_scopes", `The token is missing permissions: ${status.missingScopes.join(", ")}.`, "Generate a token with these permissions and save it again.")];
  }
  return [];
}

/**
 * Alerts from the Instagram daily history: yesterday's snapshot missing or
 * partly refused, and a 7-day follower drop.
 */
export function historyAlerts(account, igSeries, now = new Date()) {
  const out = [];
  const series = Array.isArray(igSeries) ? igSeries : [];
  const yesterday = dateKey(now.getTime() - DAY_MS);
  const latest = series.find((r) => r.date === yesterday);

  if (!latest) {
    out.push(alert(account, "medium", "sync_failed", `No daily snapshot was saved for ${yesterday}.`, "Run 'Save Daily History Snapshot Now' in the Sheet and check its message."));
  } else {
    const refused = Object.keys(latest.metricErrors || {});
    if (refused.length) {
      const first = latest.metricErrors[refused[0]];
      out.push(alert(account, "medium", "metrics_refused", `Meta refused ${refused.join(", ")} for ${yesterday}: ${first?.message || "no reason given"}.`, first?.fix || "Use Admin → Check connection for this account."));
    }
  }

  const withFollowers = series.filter((r) => num(r.followers) != null);
  const newest = withFollowers[withFollowers.length - 1];
  const weekAgo = newest && withFollowers.find((r) => r.date === dateKey(Date.parse(`${newest.date}T00:00:00Z`) - 7 * DAY_MS));
  if (newest && weekAgo) {
    const change = newest.followers - weekAgo.followers;
    const threshold = Math.max(FOLLOWER_DROP_MIN, (weekAgo.followers * FOLLOWER_DROP_PCT) / 100);
    if (change < 0 && -change >= threshold) {
      out.push(alert(account, "medium", "follower_drop", `Followers fell by ${-change} in 7 days (${weekAgo.followers} → ${newest.followers}).`, "Check recent posts and comments for what changed."));
    }
  }
  return out;
}

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const interactions = (p) => (num(p?.likes) || 0) + (num(p?.comments) || 0);

/**
 * Posts from the last 7 days that did ≥2× or ≤0.5× the median interactions
 * of the account's earlier posts. Needs OUTLIER_MIN_BASELINE earlier posts,
 * otherwise no verdict.
 */
export function detectPostOutliers(posts, now = new Date()) {
  const list = (Array.isArray(posts) ? posts : []).filter((p) => Number.isFinite(Date.parse(p?.timestamp)));
  const cutoff = now.getTime() - 7 * DAY_MS;
  const recent = list.filter((p) => Date.parse(p.timestamp) >= cutoff);
  const baseline = list.filter((p) => Date.parse(p.timestamp) < cutoff).map(interactions);
  const base = median(baseline);
  if (baseline.length < OUTLIER_MIN_BASELINE || !base) return { baselineMedian: base, outliers: [] };

  const outliers = [];
  for (const p of recent) {
    const ratio = interactions(p) / base;
    if (ratio >= OUTLIER_HIGH || ratio <= OUTLIER_LOW) {
      outliers.push({
        id: p.id,
        direction: ratio >= OUTLIER_HIGH ? "over" : "under",
        ratio: Math.round(ratio * 10) / 10,
        interactions: interactions(p),
        timestamp: p.timestamp,
        permalink: p.permalink || "",
        caption: String(p.caption || "").slice(0, 80),
      });
    }
  }
  return { baselineMedian: base, outliers };
}

/** Outlier posts as alerts (low severity: informational). */
export function postAlerts(account, outlierResult) {
  return (outlierResult?.outliers || []).map((o) =>
    alert(
      account,
      "low",
      o.direction === "over" ? "post_outperforming" : "post_underperforming",
      `Post on ${String(o.timestamp).slice(0, 10)} got ${o.interactions} interactions — ${o.ratio}× the usual ${outlierResult.baselineMedian}.${o.caption ? ` "${o.caption}"` : ""}`,
      o.permalink || null
    )
  );
}

function lastDays(series, days, now) {
  const from = dateKey(now.getTime() - days * DAY_MS);
  return (Array.isArray(series) ? series : []).filter((r) => r.date >= from);
}

function sumMetric(records, pick) {
  const values = records.map(pick).filter((v) => num(v) != null);
  return values.length ? values.reduce((s, v) => s + v, 0) : null;
}

function changeOver(series, key, days) {
  const withKey = (Array.isArray(series) ? series : []).filter((r) => num(r[key]) != null);
  const newest = withKey[withKey.length - 1];
  if (!newest) return null;
  const target = dateKey(Date.parse(`${newest.date}T00:00:00Z`) - days * DAY_MS);
  const old = withKey.find((r) => r.date === target);
  return old ? newest[key] - old[key] : null;
}

/** One account's weekly numbers from stored history and recent posts. */
export function buildWeeklySummary({ account, igSeries = [], ytSeries = [], posts = [], now = new Date() }) {
  const week = lastDays(igSeries, 7, now);
  const ytWithTotals = (ytSeries || []).filter((r) => num(r.subscribers) != null || num(r.totalViews) != null);
  const latestYt = ytWithTotals[ytWithTotals.length - 1] || null;
  const cutoff = now.getTime() - 7 * DAY_MS;
  const weekPosts = (posts || []).filter((p) => Date.parse(p?.timestamp) >= cutoff);
  const top = [...weekPosts].sort((a, b) => interactions(b) - interactions(a))[0] || null;
  const followersNow = [...igSeries].reverse().find((r) => num(r.followers) != null)?.followers ?? null;

  return {
    accountId: account.id,
    accountName: account.name || account.id,
    daysCovered: week.length,
    followers: followersNow,
    followersChange7: changeOver(igSeries, "followers", 7),
    views7: sumMetric(week, (r) => r.metrics?.views),
    reach7: sumMetric(week, (r) => r.metrics?.reach),
    profileVisits7: sumMetric(week, (r) => r.metrics?.profile_views),
    interactions7: sumMetric(week, (r) => r.metrics?.total_interactions),
    postsPublished7: weekPosts.length,
    topPost: top ? { interactions: interactions(top), permalink: top.permalink || "", date: String(top.timestamp).slice(0, 10) } : null,
    ytSubscribers: latestYt ? num(latestYt.subscribers) : null,
    ytSubscribersChange7: changeOver(ytSeries, "subscribers", 7),
    ytViewsGain7: changeOver(ytSeries, "totalViews", 7),
  };
}

/** Workbook sheets for the weekly email attachment. */
export function buildDigestSheets(summaries, alerts) {
  const NA = "Not available";
  const v = (x) => num(x) ?? NA;
  const sheets = [
    {
      name: "Weekly summary",
      rows: [
        ["Account", "Days covered", "IG followers", "Follower change (7d)", "Views (7d)", "Reach (sum of daily, 7d)", "Profile visits (7d)", "Interactions (7d)", "Posts (7d)", "Top post interactions", "Top post link", "YT subscribers", "YT subscriber change (7d)", "YT views gained (7d)"],
        ...summaries.map((s) => [
          s.accountName,
          s.daysCovered,
          v(s.followers),
          v(s.followersChange7),
          v(s.views7),
          v(s.reach7),
          v(s.profileVisits7),
          v(s.interactions7),
          s.postsPublished7,
          v(s.topPost?.interactions),
          s.topPost?.permalink || "",
          v(s.ytSubscribers),
          v(s.ytSubscribersChange7),
          v(s.ytViewsGain7),
        ]),
      ],
    },
  ];
  if (alerts.length) {
    sheets.push({
      name: "Alerts",
      rows: [["Account", "Severity", "Alert", "What to do"], ...alerts.map((a) => [a.accountName, a.severity, a.message, a.fix || ""])],
    });
  }
  return sheets;
}
