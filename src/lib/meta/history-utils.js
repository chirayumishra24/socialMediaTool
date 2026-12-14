/**
 * Pure helpers for the daily analytics history (no I/O, importable by tests).
 *
 * One record per account per UTC day:
 *   Instagram → analytics_snapshots/daily_<accountId>_<YYYY-MM-DD>
 *   YouTube   → youtube_snapshots/daily_<accountId>_<YYYY-MM-DD>
 *
 * The `daily_` prefix keeps these out of getRecentSnapshots(), which scans
 * `snap_<accountId>_` for the deep-insights snapshots that computeTrends reads.
 */

const DAY_MS = 86_400_000;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Instagram account metrics captured for one day (Meta total_value). */
export const IG_DAILY_METRICS = [
  "views",
  "reach",
  "profile_views",
  "website_clicks",
  "accounts_engaged",
  "total_interactions",
];

/** How far back a day can be captured (Meta allows ~30 days per insights query). */
export const MAX_BACKFILL_DAYS = 28;

export const HISTORY_RANGES = [30, 90, 365];

export function isDateKey(value) {
  if (typeof value !== "string" || !DATE_KEY_RE.test(value)) return false;
  const t = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** YYYY-MM-DD of the UTC day before `now`. */
export function previousUtcDateKey(now = new Date()) {
  return new Date(now.getTime() - DAY_MS).toISOString().slice(0, 10);
}

/** Unix-second bounds [since, until) of a UTC day. */
export function utcDayBounds(dateKey) {
  const since = Math.floor(Date.parse(`${dateKey}T00:00:00Z`) / 1000);
  return { since, until: since + 86400 };
}

export function historyDocId(accountId, dateKey) {
  return `daily_${accountId}_${dateKey}`;
}

/**
 * Whether `dateKey` may be captured: a complete day (yesterday or earlier)
 * no more than MAX_BACKFILL_DAYS back. Returns an error message or null.
 */
export function validateCaptureDate(dateKey, now = new Date()) {
  if (!isDateKey(dateKey)) return "date must be YYYY-MM-DD";
  const latest = previousUtcDateKey(now);
  if (dateKey > latest) return `date must be ${latest} or earlier (a complete UTC day)`;
  const earliest = new Date(Date.parse(`${latest}T00:00:00Z`) - (MAX_BACKFILL_DAYS - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  if (dateKey < earliest) return `date must be ${earliest} or later (Meta keeps ${MAX_BACKFILL_DAYS} days per query)`;
  return null;
}

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Sort records by date and add day-over-day changes for running totals.
 * A change is null when the previous calendar day is missing — a gap is
 * never bridged into an invented daily change.
 *
 * @param {object[]} records   history docs ({ date, ...fields })
 * @param {string[]} totalKeys fields that are running totals (followers, subscribers…)
 */
export function buildHistorySeries(records, totalKeys = []) {
  const sorted = (Array.isArray(records) ? records : [])
    .filter((r) => r && isDateKey(r.date))
    .sort((a, b) => a.date.localeCompare(b.date));

  return sorted.map((rec, i) => {
    const prev = sorted[i - 1];
    const consecutive =
      prev && Date.parse(`${rec.date}T00:00:00Z`) - Date.parse(`${prev.date}T00:00:00Z`) === DAY_MS;
    const changes = {};
    for (const key of totalKeys) {
      const cur = num(rec[key]);
      const before = consecutive ? num(prev[key]) : null;
      changes[`${key}Change`] = cur != null && before != null ? cur - before : null;
    }
    return { ...rec, ...changes };
  });
}

/**
 * Spreadsheet sheet for a history series. Missing values are written as
 * "Not available", never 0.
 * @param {"instagram"|"youtube"} platform
 */
export function buildHistorySheet(platform, series) {
  const NA = "Not available";
  const v = (x) => num(x) ?? NA;
  if (platform === "youtube") {
    return {
      name: "History",
      rows: [
        ["Date (UTC)", "Subscribers", "Subscriber change", "Total channel views", "View change", "Videos", "Captured at"],
        ...series.map((r) => [
          r.date,
          v(r.subscribers),
          v(r.subscribersChange),
          v(r.totalViews),
          v(r.totalViewsChange),
          v(r.videoCount),
          r.capturedAt || NA,
        ]),
      ],
    };
  }
  return {
    name: "History",
    rows: [
      [
        "Date (UTC)",
        "Followers",
        "Follower change",
        "Views",
        "Reach",
        "Profile visits",
        "Website clicks",
        "Accounts engaged",
        "Interactions",
        "Captured at",
      ],
      ...series.map((r) => [
        r.date,
        v(r.followers),
        v(r.followersChange),
        v(r.metrics?.views),
        v(r.metrics?.reach),
        v(r.metrics?.profile_views),
        v(r.metrics?.website_clicks),
        v(r.metrics?.accounts_engaged),
        v(r.metrics?.total_interactions),
        r.capturedAt || NA,
      ]),
    ],
  };
}
