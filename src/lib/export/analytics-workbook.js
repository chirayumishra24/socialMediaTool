/**
 * Turns the data the Instagram and YouTube analytics screens already hold into
 * spreadsheet sheets for buildXlsx.
 *
 * Provenance rules (see .claude/skills/social-media/SKILL.md, "Where the
 * Numbers Come From"): every Summary row names its source, a value that was
 * not measured is written as "Not available" (never 0), and synthesized data —
 * the posting-time heatmap — is never exported.
 */

import {
  FORMATS,
  interactionsOf,
  summarizePosts,
  weeklyInteractions,
  hashtagLift,
  bestPublishDay,
} from "../post-metrics.js";
import { attachVideoStats } from "../youtube/video-stats.js";
import { buildMonthlyBreakdown, buildMonthlySheets, buildPlannerSheet, instagramMonthlyItems, youtubeMonthlyItems } from "../monthly-breakdown.js";
import { STORIES_SHEET_HEADER, buildStoriesSheetRows, summarizeStories } from "../meta/stories-utils.js";

const NA = "Not available";
const DAY_MS = 86_400_000;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const orNA = (v) => num(v) ?? NA;
const round = (v, digits = 2) => (num(v) == null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const dateOnly = (iso) => (iso ? String(iso).slice(0, 10) : null);
const byDateDesc = (key) => (a, b) => String(b?.[key] || "").localeCompare(String(a?.[key] || ""));

function dateTimeUtc(iso) {
  const t = Date.parse(iso);
  return Number.isFinite(t) ? `${new Date(t).toISOString().slice(0, 16).replace("T", " ")} UTC` : null;
}

const SUMMARY_HEADER = ["Metric", "Last 7 days", "Last 28 days", "Source"];

/** Header for a summary exported while a calendar week is selected: one value column. */
const weekHeader = (startDate, endDate) => ["Metric", `Selected week (${startDate} → ${endDate})`, null, "Source"];

/** Adds a sheet only when it has data rows beyond the header. */
function pushSheet(sheets, name, header, rows) {
  if (rows.length) sheets.push({ name, rows: [header, ...rows] });
}

/**
 * @param {object} input
 * @param {string} input.accountName
 * @param {string} input.handle            Instagram handle without "@"
 * @param {object|null} input.overview      /api/meta/insights/overview payload (connected) or null
 * @param {object[]} input.posts            /api/meta/instagram/scrape posts
 * @param {number|null} input.followers
 * @param {object[]|null} [input.stories]   saved stories for the window (own account only); null = not applicable
 * @param {object[]} [input.allPosts]       every loaded post, for the monthly sheets (defaults to `posts`)
 * @param {string} [input.exportedAt]       ISO timestamp
 */
export function buildInstagramSheets({ accountName, handle, overview, posts = [], followers = null, stories = null, allPosts = null, exportedAt = new Date().toISOString() }) {
  const list = Array.isArray(posts) ? posts : [];
  const connected = Boolean(overview?.connected);
  const week = overview?.windows?.week || {};
  const month = overview?.windows?.month || {};
  const fg = overview?.followerGrowth || null;
  // A selected calendar week fills one column; the rolling 7/28-day windows don't apply.
  const sel = connected ? overview?.selectedWeek || null : null;
  const summary = summarizePosts(list, followers);
  const best = bestPublishDay(list);

  const META = connected
    ? "Measured — Meta Graph API account insights"
    : "Not available — Meta account insights not connected for this account";
  const POSTS_SRC = list.length
    ? `Derived from the ${list.length} most recent posts (likes + comments)`
    : "Not available — no posts loaded";

  const windowRow = (label, w, m) =>
    sel ? [label, orNA(w), null, META] : [label, connected ? orNA(w) : NA, connected ? orNA(m) : NA, META];
  const postRow = (label, value) => [label, value ?? NA, null, POSTS_SRC];

  const summaryRows = [
    ["Account", accountName || NA, null, null],
    ["Instagram handle", handle ? `@${handle}` : NA, null, null],
    ["Exported at", dateTimeUtc(exportedAt) || exportedAt, null, null],
    ["Followers", orNA(followers), null, num(followers) == null ? NA : connected ? META : "Instagram profile"],
    ["Following", connected ? orNA(overview.following) : NA, null, META],
    ["Posts on profile", connected ? orNA(overview.mediaCount) : NA, null, META],
    windowRow("Follower net change", sel ? sel.followerNetGrowth : fg?.weeklyGrowth, fg?.monthlyGrowth),
    windowRow("Follower growth %", round(sel ? sel.followerGrowthPct : fg?.weeklyGrowthPct), round(fg?.monthlyGrowthPct)),
    windowRow("Views", week.views, month.views),
    windowRow("Reach", week.reach, month.reach),
    windowRow("Accounts engaged", week.accountsEngaged, month.accountsEngaged),
    windowRow("Total interactions", week.totalInteractions, month.totalInteractions),
    windowRow("Profile visits", week.profileViews, month.profileViews),
    windowRow("Saves", week.saves, month.saves),
    windowRow("Shares", week.shares, month.shares),
    windowRow("Website clicks", week.websiteClicks, month.websiteClicks),
    postRow("Posts analysed", summary.postCount),
    postRow("Oldest post analysed", dateOnly(summary.since)),
    postRow("Total likes", list.length ? summary.totalLikes : null),
    postRow("Total comments", list.length ? summary.totalComments : null),
    postRow("Avg interactions per post", round(summary.avgInteractions, 1)),
    postRow("Engagement rate % (avg interactions ÷ followers)", round(summary.engagementRate)),
    postRow("Top format", summary.topFormat?.label),
    [
      "Best publish day (UTC)",
      best ? `${best.day} — avg ${round(best.avgInteractions, 1)} interactions over ${best.posts} posts` : NA,
      null,
      best ? POSTS_SRC : "Not available — needs 2+ posts on the same weekday",
    ],
  ];

  if (Array.isArray(stories)) {
    const st = summarizeStories(stories);
    const STORY_SRC = st.count
      ? `Measured — ${st.count} stories saved while live (Meta keeps stories 24 hours)`
      : "Not available — no stories saved for this period";
    summaryRows.push(
      ["Stories published (saved)", st.count, null, STORY_SRC],
      ["Story views (total)", orNA(st.totals.views), null, STORY_SRC],
      ["Story reach (total)", orNA(st.totals.reach), null, STORY_SRC],
      ["Story replies (total)", orNA(st.totals.replies), null, STORY_SRC],
      ["Story shares (total)", orNA(st.totals.shares), null, STORY_SRC]
    );
  }

  const sheets = [{ name: "Summary", rows: [sel ? weekHeader(sel.startDate, sel.endDate) : SUMMARY_HEADER, ...summaryRows] }];

  // Per-post insight columns are only included when at least one post has them.
  const optional = [
    ["views", "Views"],
    ["reach", "Reach"],
    ["saves", "Saves"],
    ["shares", "Shares"],
  ].filter(([key]) => list.some((p) => num(p?.[key]) != null));
  const showEngagement = num(followers) > 0;
  pushSheet(
    sheets,
    "Posts",
    [
      "Published (UTC)",
      "Format",
      "Likes",
      "Comments",
      "Interactions",
      ...(showEngagement ? ["Engagement % of followers"] : []),
      ...optional.map(([, label]) => label),
      "Hashtags",
      "Caption",
      "Link",
    ],
    [...list].sort(byDateDesc("timestamp")).map((p) => [
      dateTimeUtc(p.timestamp),
      FORMATS.find((f) => f.match === p.contentType)?.label || "Static",
      num(Number(p.likes) || 0),
      num(Number(p.comments) || 0),
      interactionsOf(p),
      ...(showEngagement ? [round((interactionsOf(p) / followers) * 100)] : []),
      ...optional.map(([key]) => num(p[key])),
      (p.hashtags || []).join(" "),
      p.caption || "",
      p.url || "",
    ])
  );

  if (Array.isArray(stories)) {
    sheets.push({
      name: "Stories",
      rows: stories.length
        ? [STORIES_SHEET_HEADER, ...buildStoriesSheetRows(stories)]
        : [
            STORIES_SHEET_HEADER,
            ["No stories saved for this period. Meta only reports a story while it is live (24 hours); the tool saves live stories hourly, so stories that expired before saving started can't be recovered."],
          ],
    });
  }

  // Weeks older than the oldest analysed post are not covered, so they are dropped rather than shown as 0.
  const since = Date.parse(summary.since);
  pushSheet(
    sheets,
    "Weekly interactions",
    ["Week starting (Mon, UTC)", "Posts", "Reels interactions", "Carousel interactions", "Static interactions", "Total interactions"],
    Number.isFinite(since)
      ? weeklyInteractions(list, 12)
          .filter((b) => b.start + 7 * DAY_MS > since)
          .map((b) => [
            new Date(b.start).toISOString().slice(0, 10),
            b.posts,
            b.reels,
            b.carousels,
            b.static,
            b.reels + b.carousels + b.static,
          ])
      : []
  );

  pushSheet(
    sheets,
    "Formats",
    ["Format", "Posts", "Avg interactions per post"],
    list.length ? summary.byFormat.map((f) => [f.label, f.count, round(f.avgInteractions, 1)]) : []
  );

  pushSheet(
    sheets,
    "Hashtags",
    ["Hashtag", "Posts", "Avg interactions", "Lift vs account average (×)"],
    hashtagLift(list, { limit: 50 }).map((h) => [h.tag, h.posts, round(h.avgInteractions, 1), round(h.lift)])
  );

  pushSheet(
    sheets,
    "Follower trend",
    ["Date (UTC)", "Followers (derived from Meta daily net change)"],
    (fg?.series || []).map((d) => [dateOnly(d.date), num(d.followers)])
  );

  sheets.push(...buildMonthlySheets(buildMonthlyBreakdown(instagramMonthlyItems(allPosts || list))));
  sheets.push(...buildPlannerSheet(instagramMonthlyItems(allPosts || list)));

  const demo = overview?.demographics || null;
  pushSheet(sheets, "Audience", ["Breakdown", "Value", "Followers"], [
    ...(demo?.topCities || []).map((e) => ["City", e.name, num(e.count)]),
    ...(demo?.topCountries || []).map((e) => ["Country", e.name, num(e.count)]),
    ...(demo?.topAgeGender || []).map((e) => ["Age & gender", e.name, num(e.count)]),
  ]);

  return sheets;
}

/** Why a per-video Studio stat is missing: not connected, or the error YouTube gave. */
function videoStatNote(stats, error) {
  if (!stats?.connected) return "Not available — YouTube Studio not connected";
  return error ? `Not available — ${error}` : NA;
}

/**
 * @param {object} input
 * @param {string} input.accountName
 * @param {object} input.data          /api/youtube/analytics payload
 * @param {string} [input.exportedAt]  ISO timestamp
 */
export function buildYouTubeSheets({ accountName, data, exportedAt = new Date().toISOString() }) {
  const channel = data?.channel || null;
  const recent = data?.recentSummary || null;
  const videoStats = data?.videoStats || null;
  const videos = attachVideoStats(Array.isArray(data?.recentVideos) ? data.recentVideos : [], videoStats);
  const v2 = data?.v2 || null;
  const studio = v2?.connected && v2?.overview ? v2 : null;
  const totals = studio?.overview?.totals || {};
  const weekly = studio?.overview?.weekly || {};
  // With a calendar week selected, Studio totals ARE that week: one value column.
  const selWeek = studio?.window?.selectedWeek ? studio.window : null;

  const CHANNEL_SRC = channel ? "Measured — YouTube Data API (public channel stats)" : "Not available — no channel loaded";
  const STUDIO = studio
    ? `Measured — YouTube Analytics (Studio), ${studio.window?.startDate} → ${studio.window?.endDate}`
    : `Not available — YouTube Analytics (Studio) ${v2?.connected ? "returned no data" : "not connected"}${v2?.error ? ` (${v2.error})` : ""}`;
  const RECENT_SRC = recent?.videosAnalyzed
    ? `Derived from the ${recent.videosAnalyzed} most recent uploads`
    : "Not available — no uploads loaded";

  const studioRow = (label, w, m) =>
    selWeek ? [label, orNA(m), null, STUDIO] : [label, studio ? orNA(w) : NA, studio ? orNA(m) : NA, STUDIO];
  const studioWeekRow = (label, w) => [label, studio && !selWeek ? orNA(w) : NA, null, STUDIO];
  const recentRow = (label, v) => [label, recent ? orNA(v) : NA, null, RECENT_SRC];

  const summaryRows = [
    ["Account", accountName || NA, null, null],
    ["Channel", channel?.title || NA, null, null],
    ["Handle", channel?.handle || NA, null, null],
    ["Channel URL", channel?.url || NA, null, null],
    ["Exported at", dateTimeUtc(exportedAt) || exportedAt, null, null],
    ["Subscribers", channel ? orNA(channel.subscribers) : NA, null, CHANNEL_SRC],
    ["Total channel views", channel ? orNA(channel.totalViews) : NA, null, CHANNEL_SRC],
    ["Videos on channel", channel ? orNA(channel.videoCount) : NA, null, CHANNEL_SRC],
    studioRow("Views", weekly.views, totals.views),
    studioWeekRow("Views change vs previous 7 days %", weekly.viewsDeltaPct),
    studioRow("Watch time (hours)", weekly.hoursWatched, totals.hoursWatched),
    studioRow("Net subscribers", weekly.netSubscribers, totals.netSubscribers),
    studioRow("Subscribers gained", weekly.subsGained, totals.subsGained),
    studioRow("Subscribers lost", weekly.subsLost, totals.subsLost),
    studioRow("Avg view duration (seconds)", null, totals.avgViewDurationSec),
    studioRow("Avg % viewed", null, totals.avgViewPercentage),
    studioRow("Likes", weekly.likes, totals.likes),
    studioRow("Comments", weekly.comments, totals.comments),
    studioRow("Shares", weekly.shares, totals.shares),
    recentRow("Uploads analysed", recent?.videosAnalyzed),
    recentRow("Views on those uploads", recent?.recentViews),
    recentRow("Likes on those uploads", recent?.recentLikes),
    recentRow("Comments on those uploads", recent?.recentComments),
    recentRow("Avg views per upload", round(recent?.avgViewsPerVideo, 0)),
    recentRow("Engagement rate % ((likes + comments) ÷ views)", round(recent?.engagementRate)),
    recentRow("Shorts (≤60s)", recent?.shortsCount),
    recentRow("Shorts avg views", round(recent?.shortsAvgViews, 0)),
    recentRow("Long-form (>60s)", recent?.longCount),
    recentRow("Long-form avg views", round(recent?.longAvgViews, 0)),
  ];

  const sheets = [
    { name: "Summary", rows: [selWeek ? weekHeader(selWeek.startDate, selWeek.endDate) : SUMMARY_HEADER, ...summaryRows] },
  ];

  pushSheet(
    sheets,
    "Videos",
    [
      "Published (UTC)",
      "Title",
      "Format",
      "Duration (seconds)",
      "Views",
      "Likes",
      "Comments",
      "Engagement %",
      "Shares",
      "Reach (thumbnail impressions)",
      "Link",
    ],
    [...videos].sort(byDateDesc("publishedAt")).map((v) => [
      dateTimeUtc(v.publishedAt),
      v.title || "",
      v.isShort ? "Short" : "Long",
      num(v.durationSeconds),
      num(v.views),
      num(v.likes),
      num(v.comments),
      round(v.engagementRate),
      num(v.shares) ?? videoStatNote(videoStats, videoStats?.error),
      num(v.impressions) ?? videoStatNote(videoStats, videoStats?.impressionsError),
      v.url || "",
    ])
  );

  sheets.push(...buildMonthlySheets(buildMonthlyBreakdown(youtubeMonthlyItems(videos))));
  sheets.push(...buildPlannerSheet(youtubeMonthlyItems(videos)));

  if (studio) {
    pushSheet(
      sheets,
      "Daily (Studio)",
      ["Date", "Views", "Minutes watched", "Avg view duration (s)", "Avg % viewed", "Subscribers gained", "Subscribers lost", "Net subscribers", "Likes", "Comments", "Shares"],
      (studio.overview.dailySeries || []).map((d) => [
        d.date,
        num(d.views),
        num(d.minutesWatched),
        round(d.avgViewDuration, 0),
        round(d.avgViewPct, 1),
        num(d.subsGained),
        num(d.subsLost),
        num(d.netSubscribers),
        num(d.likes),
        num(d.comments),
        num(d.shares),
      ])
    );
    pushSheet(
      sheets,
      "Traffic sources",
      ["Source", "Views", "Minutes watched", "Share of views %"],
      (studio.trafficSources || []).map((t) => [t.label || t.source, num(t.views), num(t.minutesWatched), num(t.sharePct)])
    );
    pushSheet(
      sheets,
      "Countries",
      ["Country", "Views", "Minutes watched"],
      (studio.countries || []).map((c) => [c.country, num(c.views), num(c.minutesWatched)])
    );
    pushSheet(
      sheets,
      "Demographics",
      ["Age group", "Gender", "Viewer %"],
      (studio.demographics || []).map((d) => [d.ageGroup, d.gender, num(d.viewerPercentage)])
    );
    pushSheet(
      sheets,
      "Top by watch time",
      ["Title", "Views", "Minutes watched", "Avg view duration (s)", "Avg % viewed", "Subscribers gained", "Link"],
      (studio.topVideosByWatchTime || []).map((v) => [
        v.title || v.id,
        num(v.views),
        num(v.minutesWatched),
        num(v.avgViewDurationSec),
        num(v.avgViewPercentage),
        num(v.subsGained),
        v.url || "",
      ])
    );
  }

  return sheets;
}
