/**
 * Pure rules for shared report links: what a link may hold, when it stops
 * working, and what someone without a login gets to see.
 */
import { PODCASTS_KEY } from "./report-access.js";
import { getPresetWeek, shiftWeekBounds } from "./week-filter.js";

export const SHARE_PLATFORMS = ["instagram", "youtube"];
export const SHARE_EXPIRY_DAYS = [7, 30, 90];
/** Visitors can look back over this many complete weeks, no further. */
export const SHARE_WEEKS = 4;

export const isShareToken = (token) => /^[A-Za-z0-9_-]{32}$/.test(String(token || ""));

/**
 * Check an admin's request for a new link.
 * @returns {{ error: string } | { value: { name, brandKeys, platforms, expiresAt } }}
 */
export function validateShareInput(body, knownBrandKeys, now = new Date()) {
  const unique = (list) => [...new Set(Array.isArray(list) ? list.map(String) : [])];
  const brandKeys = unique(body?.brandKeys);
  const platforms = unique(body?.platforms);
  if (!brandKeys.length) return { error: "Choose at least one branch" };
  if (brandKeys.some((b) => !knownBrandKeys.includes(b))) return { error: "Unknown branch" };
  if (!platforms.length) return { error: "Choose Instagram, YouTube or both" };
  if (platforms.some((p) => !SHARE_PLATFORMS.includes(p))) return { error: "Unknown platform" };

  // null means "until turned off"; anything else must be an offered length.
  const days = body?.expiresInDays ?? null;
  if (days !== null && !SHARE_EXPIRY_DAYS.includes(days)) return { error: "Unknown expiry" };
  return {
    value: {
      name: String(body?.name || "").replace(/\s+/g, " ").trim().slice(0, 80),
      brandKeys,
      platforms: SHARE_PLATFORMS.filter((p) => platforms.includes(p)),
      expiresAt: days === null ? null : new Date(now.getTime() + days * 86400 * 1000).toISOString(),
    },
  };
}

export function isShareExpired(share, now = new Date()) {
  return Boolean(share?.expiresAt) && Date.parse(share.expiresAt) <= now.getTime();
}

/** Whether a visitor may ask for the week starting `startDate`. */
export function isShareableWeek(startDate, now = new Date()) {
  const last = getPresetWeek("last", now);
  return startDate <= last.startDate && startDate >= shiftWeekBounds(last.startDate, -(SHARE_WEEKS - 1)).startDate;
}

/** The Podcasts section, field by field. It only holds public YouTube numbers. */
function sharedPodcasts({ error, schools, rows, total, items, unreadable }) {
  if (error) return { error };
  const cell = (c) => c && { episodes: c.episodes, views: c.views, likes: c.likes, comments: c.comments, clips: c.clips };
  const period = (t = {}) =>
    Object.fromEntries(Object.entries(t).map(([metric, { target, difference, status }]) => [metric, { target, difference, status }]));
  const targets = (r) => ({ weekly: period(r.targets?.weekly), monthly: period(r.targets?.monthly) });
  const item = ({ id, title, permalink, publishedAt, clip, school, views, likes, comments }) => ({
    id, title, permalink, publishedAt, clip, school, views, likes, comments,
  });
  return {
    schools: schools.map(({ key, label }) => ({ key, label })),
    rows: rows.map((r) => ({ school: r.school, label: r.label, weekly: cell(r.weekly), monthly: cell(r.monthly), targets: targets(r) })),
    total: { weekly: cell(total.weekly), monthly: cell(total.monthly), targets: targets(total) },
    items: { weekly: items.weekly.map(item), monthly: items.monthly.map(item) },
    unreadable: [...unreadable],
  };
}

/**
 * The report cut down to what the link allows. Fields are listed one by one so
 * that anything added to the internal report stays private by default: account
 * problems, data sources, the sheet link and other branches are never sent.
 */
export function toSharedReport(report, share) {
  const allowed = (item) => share.brandKeys.includes(item.brandKey);
  const cell = (c) => ({
    value: c.value,
    display: c.display,
    difference: c.difference ?? null,
    progress: { pct: c.progress.pct, status: c.progress.status },
  });
  const post = (p) => ({
    id: p.id,
    title: p.title,
    permalink: p.permalink,
    publishedAt: p.publishedAt,
    format: p.format,
    boosted: p.boosted,
    views: p.views ?? null,
    likes: p.likes ?? null,
    comments: p.comments ?? null,
    saves: p.saves ?? null,
    shares: p.shares ?? null,
  });
  return {
    platforms: share.platforms,
    week: report.week,
    month: report.month,
    fetchedAt: report.fetchedAt,
    brands: report.brands.filter(allowed).map(({ brandKey, label }) => ({ brandKey, label })),
    rows: report.rows
      .filter((r) => allowed(r) && share.platforms.includes(r.platform))
      .map((r) => ({
        id: r.id,
        brandKey: r.brandKey,
        brandLabel: r.brandLabel,
        platform: r.platform,
        metricKey: r.metricKey,
        metricLabel: r.metricLabel,
        sheetBrand: r.sheetBrand,
        targets: r.targets,
        weekly: cell(r.weekly),
        monthly: cell(r.monthly),
        unfollowers: r.unfollowers,
        unfollowersWeek: r.unfollowersWeek ?? null,
        unfollowersMonth: r.unfollowersMonth ?? null,
        removed: r.removed,
        part: Boolean(r.part),
        // When a number is missing, the reason can describe our setup.
        notes: [r.weekly, r.monthly].flatMap((c) => (c.value == null ? [] : c.notes)),
      })),
    podcasts: report.podcasts && share.brandKeys.includes(PODCASTS_KEY) ? sharedPodcasts(report.podcasts) : null,
    boosts: share.platforms.includes("instagram")
      ? report.boosts.filter(allowed).map((b) => ({
          brandKey: b.brandKey,
          title: b.title,
          permalink: b.permalink,
          dates: b.dates,
        }))
      : [],
    boosted: (report.boosted || [])
      .filter((b) => allowed(b) && share.platforms.includes(b.platform))
      .map(({ brandKey, platform, views, likes }) => ({ brandKey, platform, views, likes })),
    posts: (report.posts || [])
      .filter((p) => allowed(p) && share.platforms.includes(p.platform))
      .map((p) => ({
        brandKey: p.brandKey,
        platform: p.platform,
        items: p.items.map(post),
        average: { posts: p.average.posts, values: p.average.values },
      })),
  };
}
