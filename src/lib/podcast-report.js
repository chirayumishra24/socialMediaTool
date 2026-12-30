/**
 * Rules for the Podcasts section of /report: which videos are podcasts, whether
 * one is an episode or a teaser, which school it belongs to, the totals, and
 * how they compare with the targets in the Target Dashboard tab or set on /admin/targets.
 */
import { itemsIn, targetDifference } from "./target-report.js";
import { evaluateTargetProgress, parseTargetValue } from "./targets-sheet.js";
import { toIsoDate } from "./week-filter.js";

export const PODCAST_SCHOOLS = [
  { key: "ccws", label: "CCWS" },
  { key: "cchs", label: "CCHS" },
  { key: "playbox", label: "Playbox" },
  { key: "ccis", label: "CCIS" },
];
const NOT_SET = { key: null, label: "School not set" };

/** One channel can carry several schools; with only one, every podcast is that school's. */
export const PODCAST_CHANNELS = [
  { id: "UCdU0oZ8WwbyNpTUCT3aiagQ", name: "Cambridge Court Group of Schools", schools: ["ccws", "cchs", "playbox"] },
  { id: "UCL4-SbPaC1KWpM53Gmpwedw", name: "CCIS", schools: ["ccis"] },
];

const PODCAST_TITLE = /podcast|speak\s?space|lil['’]?\s*minds|\bepisode\b/i;
const PROMO_TITLE = /(coming|dropping) soon|out now|watch now|teaser|blooper/i;
const SCHOOL_WORDS = {
  ccws: /\bccws\b|cambridge court world school/i,
  cchs: /\bcchs\b|cambridge court high school/i,
  playbox: /play\s?box|lil['’]?\s*minds/i,
  ccis: /\bccis\b|cambridge court international school/i,
};
const TARGET_METRICS = [["episodes", /episode/i], ["views", /view/i], ["likes", /like/i], ["comments", /comment/i]];
const CLIP_SECONDS = 60;
const PROMO_SECONDS = 180; // the longest a YouTube Short can be
const TEASER_DAYS = 21; // how far a teaser may be from its episode

export const isPodcastPlaylist = (p) => p?.status?.podcastStatus === "enabled" || /podcast|speak\s?space/i.test(p?.snippet?.title || "");

/** A teaser or cut-down: a minute or less, or a short video that announces an episode. */
export function isPodcastClip({ title, durationSeconds }) {
  return durationSeconds <= CLIP_SECONDS || (durationSeconds <= PROMO_SECONDS && PROMO_TITLE.test(title || ""));
}

/** The one school the text names, or null when it names none or several. */
function schoolIn(text) {
  const named = Object.keys(SCHOOL_WORDS).filter((key) => SCHOOL_WORDS[key].test(text));
  return named.length === 1 ? named[0] : null;
}

const episodeNumber = (title) => /\b(?:episode|ep\.?|e)\s*(\d+)/i.exec(title || "")?.[1] || null;

/** The school of the episode a teaser announces: same number, closest in time. */
function schoolOfEpisode(teaser, podcasts) {
  const number = episodeNumber(teaser.title);
  const gap = (p) => Math.abs(Date.parse(p.publishedAt) - Date.parse(teaser.publishedAt));
  const [episode] = podcasts
    .filter((p) => !p.clip && number && episodeNumber(p.title) === number && gap(p) <= TEASER_DAYS * 86400 * 1000)
    .sort((a, b) => gap(a) - gap(b));
  return episode?.school || null;
}

/**
 * A channel's podcasts, each with its school when that can be told.
 * @param {object} channel   one of PODCAST_CHANNELS
 * @param {object[]} videos  from fetchYouTubeChannelAnalytics
 * @param {{ title: string, videoIds: string[] }[]} playlists  its podcast playlists
 * @param {Record<string, string>} chosen  school picked by an admin, by video id
 */
export function podcastsOf(channel, videos, playlists, chosen = {}) {
  const podcasts = videos.flatMap((v) => {
    const inLists = playlists.filter((p) => p.videoIds.includes(v.id)).map((p) => p.title);
    // No length yet means a premiere or live stream that hasn't been published.
    if (!v.durationSeconds || !(inLists.length || PODCAST_TITLE.test(v.title || ""))) return [];
    const only = channel.schools.length === 1 ? channel.schools[0] : null;
    return [{
      id: v.id,
      title: v.title,
      permalink: v.url,
      publishedAt: v.publishedAt,
      clip: isPodcastClip(v),
      school: chosen[v.id] || only || schoolIn(v.title || "") || schoolIn(inLists.join(" ")),
      views: v.views,
      likes: v.likes,
      comments: v.comments,
    }];
  });
  return podcasts.map((p) => (p.clip && !p.school ? { ...p, school: schoolOfEpisode(p, podcasts) } : p));
}

const FIELDS = ["episodes", "views", "likes", "comments", "clips"];

function totals(items) {
  const episodes = items.filter((i) => !i.clip);
  const sum = (key) => episodes.reduce((n, i) => n + (i[key] || 0), 0);
  return { episodes: episodes.length, views: sum("views"), likes: sum("likes"), comments: sum("comments"), clips: items.length - episodes.length };
}

/**
 * What a podcast row of the sheet is about. `school` is "total" for a row like
 * "Podcast - All"; null when the sheet names something we don't know.
 */
export function readPodcastTarget(row) {
  const metric = TARGET_METRICS.find(([, pattern]) => pattern.test(row.metricLabel))?.[0] || null;
  const left = row.sectionTitle.replace(/podcasts?|youtube|all|total|schools?/gi, "").replace(/[^\p{L}\p{N}]/gu, "");
  const school = schoolIn(row.sectionTitle) || (left ? null : "total");
  return school && metric ? { school, metric } : null;
}

const PERIOD_KEYS = ["weekly", "monthly"];

/**
 * One row per school, then all schools together, and metric with its targets:
 * the one set on /admin/targets for these dates, else the sheet's, else none.
 * @param {object[]} sheetRows  the sheet's podcast rows
 * @param {{ weekly?: Record<string, string>, monthly?: Record<string, string> }} [set]  target text by row id
 */
export function podcastTargetRows(sheetRows, set = {}) {
  const inSheet = sheetRows.map((t) => ({ ...t, about: readPodcastTarget(t) }));
  return [...PODCAST_SCHOOLS, { key: "total", label: "All schools" }].flatMap(({ key, label }) =>
    TARGET_METRICS.map(([metric]) => {
      const id = `podcast__${key}__${metric}`;
      const target = (period) => {
        const usual = inSheet.findLast((t) => t.about?.school === key && t.about.metric === metric && t[period].display);
        return set[period]?.[id] ? parseTargetValue(set[period][id]) : usual?.[period] || parseTargetValue("");
      };
      return {
        id, school: key, metric, brandKey: `podcast-${key}`, brandLabel: label, platform: "podcast",
        metricLabel: metric[0].toUpperCase() + metric.slice(1), weekly: target("weekly"), monthly: target("monthly"),
      };
    })
  );
}

/** Each row's results against its targets: { weekly: { views: { target, difference, status } }, monthly }. */
function withTargets(row, school, targetRows) {
  const targets = { weekly: {}, monthly: {} };
  for (const t of targetRows) {
    if (t.school !== school) continue;
    for (const period of PERIOD_KEYS) {
      if (!t[period].display) continue;
      const value = row[period]?.[t.metric] ?? null;
      targets[period][t.metric] = {
        target: t[period].display,
        difference: targetDifference(value, t[period]),
        status: evaluateTargetProgress(value, t[period]).status,
      };
    }
  }
  return { ...row, targets };
}

/** The podcast rows as the sheet's script writes them back into the tab. */
export function podcastSheetRows(report, targetRows) {
  return targetRows.flatMap((t) => {
    const about = readPodcastTarget(t);
    if (!about) return [];
    const row = about.school === "total" ? report.total : report.rows?.find((r) => r.school === about.school);
    const value = (period) => row?.[period]?.[about.metric] ?? null;
    return [{ brand: t.sectionTitle, metric: t.metricLabel, weekly: value("weekly"), monthly: value("monthly"), unfollowers: "", boosts: "", note: "" }];
  });
}

/**
 * The section for one week and its month.
 * @param {{ channel: object, podcasts: object[]|null, since: string|null }[]} loaded
 *   `podcasts` is null when the channel couldn't be read; `since` is the oldest
 *   day read when the video list was cut short, else null.
 * @param {object[]} [sheetRows]  the sheet's podcast rows
 * @param {object} [set]  targets set for these dates, as podcastTargetRows takes them
 */
export function buildPodcastReport(loaded, { week, month }, sheetRows = [], set = {}) {
  const targetRows = podcastTargetRows(sheetRows, set);
  const all = loaded.flatMap((l) => l.podcasts || []);
  const covers = (l, window) => Boolean(l.podcasts) && (!l.since || l.since < window.startDate);
  const inside = (window) => itemsIn(all, window, (p) => p.publishedAt).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  const items = { weekly: inside(week), monthly: inside(month) };
  const windows = { weekly: week, monthly: month };

  const cell = (school, period) => {
    // Unassigned episodes come from the channels that carry several schools.
    const sources = loaded.filter((l) => (school ? l.channel.schools.includes(school) : l.channel.schools.length > 1));
    return sources.every((l) => covers(l, windows[period])) ? totals(items[period].filter((p) => (p.school || null) === school)) : null;
  };
  const unassigned = [...items.weekly, ...items.monthly].some((p) => !p.school);
  const rows = [...PODCAST_SCHOOLS, ...(unassigned ? [NOT_SET] : [])].map(({ key, label }) => ({
    school: key,
    label,
    weekly: cell(key, "weekly"),
    monthly: cell(key, "monthly"),
  }));
  const total = (period) =>
    rows.some((r) => !r[period]) ? null : Object.fromEntries(FIELDS.map((f) => [f, rows.reduce((n, r) => n + r[period][f], 0)]));

  return {
    schools: PODCAST_SCHOOLS,
    rows: rows.map((r) => withTargets(r, r.school, targetRows)),
    total: withTargets({ weekly: total("weekly"), monthly: total("monthly") }, "total", targetRows),
    items,
    unknownTargets: [...new Set(sheetRows.filter((t) => !readPodcastTarget(t)).map((t) => `${t.sectionTitle}: ${t.metricLabel}`))],
    unreadable: loaded.filter((l) => !l.podcasts).map((l) => l.channel.name),
  };
}

/** The oldest day in a video list that was cut at `limit`, else null. */
export function readSince(videos, limit) {
  if (videos.length < limit) return null;
  return videos.map((v) => v.publishedAt && toIsoDate(v.publishedAt)).filter(Boolean).sort()[0] || null;
}

/** Check an admin's choice of school for an episode. */
export function validatePodcastSchool(body) {
  const videoId = String(body?.videoId || "");
  const school = String(body?.school || "");
  if (!/^[\w-]{11}$/.test(videoId)) return { error: "Unknown video" };
  if (!PODCAST_SCHOOLS.some((s) => s.key === school)) return { error: "Unknown school" };
  return { value: { videoId, school } };
}
