/**
 * Month-by-month post breakdown (views, likes, comments) for Instagram posts
 * and YouTube uploads. Pure — used by the dashboard and the Excel export.
 *
 * Only the most recent posts are loaded (50 per platform), so the month that
 * contains the oldest loaded post may be missing older posts: it is flagged
 * `partial` instead of being presented as a complete month. Averages use only
 * posts where the metric was measured; a missing view count is never 0.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function monthKey(iso) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 7) : null;
}

export function monthLabel(key) {
  const [y, m] = String(key).split("-");
  return MONTHS[Number(m) - 1] ? `${MONTHS[Number(m) - 1]} ${y}` : key;
}

/** The planner's "Post Type" words for the scrape's content types. */
function instagramPostType(contentType) {
  const t = String(contentType || "").toLowerCase();
  if (t.includes("reel") || t.includes("video")) return "Reel";
  if (t.includes("carousel")) return "Carousel";
  return t ? "Post" : "";
}

/** Instagram scrape posts (with attached insights) → breakdown items. */
export function instagramMonthlyItems(posts) {
  return (Array.isArray(posts) ? posts : []).map((p) => ({
    id: p.id,
    date: p.timestamp || null,
    title: String(p.caption || "").split("\n")[0].slice(0, 120),
    format: p.contentType || "",
    postType: instagramPostType(p.contentType),
    thumbnail: p.thumbnail || "",
    views: num(p.views),
    likes: num(p.likes),
    comments: num(p.comments),
    url: p.url || p.permalink || "",
  }));
}

/** YouTube recent uploads → breakdown items. */
export function youtubeMonthlyItems(videos) {
  return (Array.isArray(videos) ? videos : []).map((v) => ({
    id: v.id,
    date: v.publishedAt || null,
    title: v.title || "",
    format: v.isShort ? "Short" : "Long",
    postType: v.isShort ? "Short" : "Video",
    thumbnail: v.thumbnail || "",
    views: num(v.views),
    likes: num(v.likes),
    comments: num(v.comments),
    url: v.url || "",
  }));
}

function stats(items, key) {
  const values = items.map((i) => num(i[key])).filter((v) => v != null);
  const total = values.length ? values.reduce((a, b) => a + b, 0) : null;
  return {
    total,
    avg: values.length ? Math.round((total / values.length) * 10) / 10 : null,
    measured: values.length,
  };
}

/**
 * @param {object[]} items   from instagramMonthlyItems / youtubeMonthlyItems
 * @param {{ cap?: number }} [options]  how many items the source returns at most
 * @returns {Array<object>}  newest month first
 */
export function buildMonthlyBreakdown(items, { cap = 50 } = {}) {
  const dated = (Array.isArray(items) ? items : []).filter((i) => monthKey(i.date));
  if (!dated.length) return [];
  const oldest = dated.reduce((a, b) => (Date.parse(a.date) <= Date.parse(b.date) ? a : b));
  const oldestMonth = monthKey(oldest.date);
  const mayBeTruncated = (Array.isArray(items) ? items.length : 0) >= cap;

  const groups = new Map();
  for (const item of dated) {
    const key = monthKey(item.date);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(item);
  }

  return [...groups.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([month, list]) => {
      const sorted = [...list].sort((a, b) => String(b.date).localeCompare(String(a.date)));
      const views = stats(sorted, "views");
      const likes = stats(sorted, "likes");
      const comments = stats(sorted, "comments");
      return {
        month,
        label: monthLabel(month),
        partial: mayBeTruncated && month === oldestMonth,
        count: sorted.length,
        views,
        likes,
        comments,
        items: sorted,
      };
    });
}

/** Excel sheets: every post grouped by month, and one averages row per month. */
export function buildMonthlySheets(months) {
  const NA = "Not available";
  const v = (x) => num(x) ?? NA;
  const list = Array.isArray(months) ? months : [];
  if (!list.length) return [];

  const note = (m) =>
    [
      m.partial ? "Partial month — older posts in this month weren't loaded" : "",
      m.views.measured < m.count ? `Views measured for ${m.views.measured} of ${m.count} posts` : "",
    ]
      .filter(Boolean)
      .join("; ");

  const postsRows = [["Month", "Published (UTC)", "Format", "Title / caption", "Views", "Likes", "Comments", "Link"]];
  for (const m of list) {
    for (const i of m.items) {
      postsRows.push([m.label, String(i.date).slice(0, 10), i.format || "", i.title || "", v(i.views), v(i.likes), v(i.comments), i.url || ""]);
    }
    postsRows.push([`${m.label} — average`, "", "", `${m.count} posts`, v(m.views.avg), v(m.likes.avg), v(m.comments.avg), note(m)]);
  }

  const avgRows = [
    ["Month", "Posts", "Avg views", "Avg likes", "Avg comments", "Total views", "Total likes", "Total comments", "Note"],
    ...list.map((m) => [m.label, m.count, v(m.views.avg), v(m.likes.avg), v(m.comments.avg), v(m.views.total), v(m.likes.total), v(m.comments.total), note(m)]),
  ];

  return [
    { name: "Monthly averages", rows: avgRows },
    { name: "Monthly posts", rows: postsRows },
  ];
}

// ─── Planner format ─────────────────────────────────────────────────────────
// The team's SM Planner tabs list every day of the month, one row per day,
// with "Week N" on the first day of each week (Week 1 starts on the 1st, every
// later week on a Tuesday). The planner sheet fills that layout with what was
// actually published, on India time, so it can sit beside the plan.

const PLANNER_TZ = "Asia/Kolkata";
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export const PLANNER_HEADER = [
  "Week", "DATE", "Day", "Post Type", "Content", "Link", "THUMBNAIL", "COLLAB", "KIT", "Remarks", "Approval",
  "Views", "Likes", "Comments",
];

/** "YYYY-MM-DD" of an ISO timestamp in the planner's time zone, or null. */
export function plannerDay(iso, timeZone = PLANNER_TZ) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(t));
}

/**
 * Planner rows for one month: every day, posts on their day, empty days kept.
 * @param {string} month  "YYYY-MM"
 * @param {object[]} items  breakdown items whose plannerDay falls in `month`
 */
export function buildPlannerMonth(month, items, timeZone = PLANNER_TZ) {
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const byDay = new Map();
  for (const item of items) {
    const day = plannerDay(item.date, timeZone);
    if (!day || day.slice(0, 7) !== month) continue;
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(item);
  }

  const rows = [];
  let week = 0;
  for (let d = 1; d <= daysInMonth; d += 1) {
    const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const startsWeek = d === 1 || weekday === 2;
    if (startsWeek) week += 1;
    const key = `${month}-${String(d).padStart(2, "0")}`;
    const date = `${d}/${m}/${String(y).slice(2)}`;
    const posts = (byDay.get(key) || []).sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const base = (first) => [first && startsWeek ? `Week ${week}` : "", date, DAYS[weekday]];
    if (!posts.length) {
      rows.push([...base(true), "", "", "", "", "", "", "", "", "", "", ""]);
      continue;
    }
    posts.forEach((p, i) => {
      rows.push([
        ...base(i === 0),
        p.postType || p.format || "",
        p.title || "",
        p.url || "",
        p.thumbnail || "",
        "", "", "", "",
        num(p.views) ?? "Not available",
        num(p.likes) ?? "Not available",
        num(p.comments) ?? "Not available",
      ]);
    });
  }
  return rows;
}

/**
 * One "Planner format" sheet: each loaded month (newest first) under a title
 * row, laid out like the SM Planner tabs. The oldest month is marked partial
 * when the post list may have been cut off at `cap`.
 */
export function buildPlannerSheet(items, { cap = 50, timeZone = PLANNER_TZ } = {}) {
  const list = (Array.isArray(items) ? items : []).filter((i) => plannerDay(i.date, timeZone));
  if (!list.length) return [];
  const months = [...new Set(list.map((i) => plannerDay(i.date, timeZone).slice(0, 7)))].sort().reverse();
  const oldest = months[months.length - 1];
  const mayBeTruncated = (Array.isArray(items) ? items.length : 0) >= cap;

  const rows = [];
  months.forEach((month, idx) => {
    if (idx > 0) rows.push([]);
    const partial = mayBeTruncated && month === oldest ? " — partial month, older posts weren't loaded" : "";
    rows.push([`${monthLabel(month)} (dates in India time)${partial}`]);
    rows.push(PLANNER_HEADER);
    rows.push(...buildPlannerMonth(month, list, timeZone));
  });
  return [{ name: "Planner format", rows }];
}
