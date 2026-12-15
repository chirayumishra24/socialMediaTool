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

/** Instagram scrape posts (with attached insights) → breakdown items. */
export function instagramMonthlyItems(posts) {
  return (Array.isArray(posts) ? posts : []).map((p) => ({
    id: p.id,
    date: p.timestamp || null,
    title: String(p.caption || "").split("\n")[0].slice(0, 120),
    format: p.contentType || "",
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
