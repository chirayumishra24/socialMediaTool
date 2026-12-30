/**
 * How /report lays out the rows it is given. Runs in the browser and on public
 * links, so it must not import target-report.js or targets-sheet.js (they hold
 * the sheet's id).
 */
const PERIODS = ["weekly", "monthly"];
const JUDGED = ["achieved", "on-track", "behind"];

// Post-count rows, with the singular and plural used to list them in one line.
const CONTENT_NAMES = {
  reels: ["reel", "reels"],
  carousels: ["carousel", "carousels"],
  static_posts: ["static post", "static posts"],
  long_videos: ["long video", "long videos"],
  shorts: ["Short (up to 60 s)", "Shorts (up to 60 s)"],
};

const AMOUNT = String.raw`\d[\d,]*(?:\.\d+)?`;
/** What may be typed as a target: 800, 5,000, 5k or 8000-10000. Also an input's `pattern`. */
export const TARGET_PATTERN = String.raw`\s*${AMOUNT}\s*[kKmM]?(?:\s*(?:-|–)\s*${AMOUNT}\s*[kKmM]?)?\s*`;
const MULTIPLIER = { k: 1e3, m: 1e6 };
const grouped = (text, times = 1) =>
  (Math.round(Number(text.replaceAll(",", "")) * times * 100) / 100).toLocaleString("en-IN");

/** "5k" → "5,000", "8000-10000" → "8,000–10,000"; other words stay as typed. */
export function formatTarget(text) {
  return String(text || "")
    .replace(new RegExp(`(${AMOUNT})\\s*([km])\\b`, "gi"), (_, n, unit) => grouped(n, MULTIPLIER[unit.toLowerCase()]))
    .replace(new RegExp(`^(${AMOUNT})(?:\\s*[–-]\\s*(${AMOUNT}))?`), (_, from, to) => grouped(from) + (to ? `–${grouped(to)}` : ""));
}

/** The metric's name on our pages; the sheet spells some differently. */
export const metricLabel = (row) =>
  row.metricLabel.replace(/^followers\s+growth$/i, "Followers Growth").replace(/^impressions?$/i, "Views");

/** Targets met out of those that could be checked; null when none could. */
export function metTargets(rows, period) {
  const judged = rows.filter((r) => JUDGED.includes(r[period].progress.status));
  return judged.length ? { met: judged.filter((r) => r[period].progress.status === "achieved").length, of: judged.length } : null;
}

const isBelow = (row) => PERIODS.some((p) => row[p].progress.status === "behind");
const hasNumber = (rows, period) => rows.some((r) => r[period].value != null);

/** "2 reels, 1 carousel, 1 static post" for one period. */
function contentText(rows, period) {
  if (rows.some((r) => r[period].value == null)) return "Not available";
  if (rows.every((r) => r[period].value === 0)) return "None";
  return rows
    .map((r) => `${r[period].value.toLocaleString("en-IN")} ${CONTENT_NAMES[r.metricKey][r[period].value === 1 ? 0 : 1]}`)
    .join(", ");
}

/**
 * One brand on one platform, ready to draw: post counts become one line, and a
 * period without a single number is flagged so it is said once, not per row.
 * `belowOnly` keeps just the metrics that are below target in either period.
 */
export function layoutBlock(allRows, { belowOnly = false } = {}) {
  const content = allRows.filter((r) => CONTENT_NAMES[r.metricKey]);
  const metrics = allRows.filter((r) => !CONTENT_NAMES[r.metricKey]);
  const missing = Object.fromEntries(PERIODS.map((p) => [p, !hasNumber(metrics, p)]));
  const noNumbers = missing.weekly && missing.monthly;
  const showContent = !belowOnly && content.length > 0 && (!noNumbers || PERIODS.some((p) => hasNumber(content, p)));
  return {
    rows: belowOnly ? metrics.filter(isBelow) : noNumbers ? metrics.filter((r) => !r.part) : metrics,
    content: showContent ? Object.fromEntries(PERIODS.map((p) => [p, contentText(content, p)])) : null,
    missing,
    noNumbers,
    met: Object.fromEntries(PERIODS.map((p) => [p, metTargets(metrics, p)])),
  };
}

const PODCAST_METRICS = [["episodes", "Episodes"], ["views", "Views"], ["likes", "Likes"], ["comments", "Comments"], ["clips", "Teasers"]];

/** One school's podcasts as metric rows, shaped like the rows of the target tables. */
export function podcastBlock(school, { belowOnly = false } = {}) {
  const rows = PODCAST_METRICS.map(([key, metricLabel]) => {
    const cell = (period) => {
      const about = school.targets[period][key];
      return { value: school[period]?.[key] ?? null, difference: about?.difference ?? null, progress: { status: about?.status || "qualitative" } };
    };
    const target = (period) => school.targets[period][key]?.target || "";
    return { id: key, metricLabel, weekly: cell("weekly"), monthly: cell("monthly"), targets: { weekly: target("weekly"), monthly: target("monthly") } };
  });
  return {
    rows: belowOnly ? rows.filter(isBelow) : rows,
    missing: { weekly: !school.weekly, monthly: !school.monthly },
    met: Object.fromEntries(PERIODS.map((p) => [p, metTargets(rows, p)])),
  };
}

/** Filters saved by an earlier visit; anything unreadable means none. */
export function parseSavedFilters(text) {
  let saved = null;
  try {
    saved = JSON.parse(text);
  } catch { /* not ours, or cut short */ }
  return {
    hidden: Array.isArray(saved?.hidden) ? saved.hidden.filter((id) => typeof id === "string") : [],
    belowOnly: saved?.belowOnly === true,
  };
}
