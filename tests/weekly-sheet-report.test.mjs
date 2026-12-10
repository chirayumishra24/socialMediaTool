import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WEEKLY_SHEET_HEADERS,
  resolveWeekWindow,
  buildWeeklySheetReport,
} from "../src/lib/weekly-sheet-report.js";
import { isPublicApiRequest } from "../src/lib/auth/core.js";

test("isPublicApiRequest allows GET /api/sheets/weekly-report (route verifies CRON_SECRET or session)", () => {
  assert.equal(isPublicApiRequest({ pathname: "/api/sheets/weekly-report", method: "GET" }), true);
  assert.equal(isPublicApiRequest({ pathname: "/api/sheets/weekly-report", method: "POST" }), false);
});

test("resolveWeekWindow defaults to rolling 7 inclusive UTC days and swaps reversed dates", () => {
  const now = Date.parse("2026-12-10T10:00:00.000Z");
  const w = resolveWeekWindow({ now });
  assert.equal(w.startDate, "2026-12-04");
  assert.equal(w.endDate, "2026-12-10");

  const swapped = resolveWeekWindow({ startDate: "2026-12-10", endDate: "2026-12-01" });
  assert.equal(swapped.startDate, "2026-12-01");
  assert.equal(swapped.endDate, "2026-12-10");
});

test("buildWeeklySheetReport aggregates all 9 measured weekly metrics accurately", () => {
  const now = Date.parse("2026-12-10T10:00:00.000Z");

  const report = buildWeeklySheetReport({
    account: { id: "skillizee", name: "Skilizee.io" },
    startDate: "2026-12-04",
    endDate: "2026-12-10",
    now,
    igOverview: {
      connected: true,
      followers: 1350,
      followerGrowth: {
        weeklyGrowth: 24,
        weeklyGrowthPct: (24 / 1326) * 100,
        monthlyGrowth: 50,
        monthlyGrowthPct: (50 / 1300) * 100,
      },
    },
    igPosts: [
      {
        id: "ig1",
        caption: "New Student Podcast Episode 4 #podcast",
        format: "Reel",
        mediaProductType: "REELS",
        comments: 14,
        timestamp: "2026-12-08T12:00:00Z",
        insights: { videoViews: 1200, reach: 950, shares: 18, saved: 32 },
      },
      {
        id: "ig2",
        caption: "Campus Reel Highlight",
        format: "Reel",
        mediaProductType: "REELS",
        comments: 3,
        timestamp: "2026-12-06T09:00:00Z",
        insights: { videoViews: 600, reach: 450, shares: 4, saved: 5 },
      },
      {
        id: "ig-old",
        caption: "Old Podcast Ep 3",
        format: "Reel",
        mediaProductType: "REELS",
        comments: 99,
        timestamp: "2026-11-20T09:00:00Z",
        insights: { videoViews: 5000, reach: 4000, shares: 50, saved: 80 },
      },
    ],
    ytV3: {
      channel: { id: "UC123", subscribers: 820 },
      recentVideos: [
        {
          id: "yt1",
          title: "SkilliZee Podcast Ep 4: Future Founders",
          publishedAt: "2026-12-08T14:00:00Z",
          isShort: false,
          views: 430,
        },
        {
          id: "yt2",
          title: "Quick Tip #Shorts",
          publishedAt: "2026-12-07T14:00:00Z",
          isShort: true,
          views: 910,
        },
        {
          id: "yt-old",
          title: "Old Short",
          publishedAt: "2026-11-15T14:00:00Z",
          isShort: true,
          views: 3000,
        },
      ],
    },
    ytV2: {
      connected: true,
      overview: {
        totals: { netSubscribers: 45 },
        weekly: { netSubscribers: 19 },
        dailySeries: [{ date: "2026-12-08", shares: 7 }],
      },
    },
  });

  assert.equal(report.rows.length, WEEKLY_SHEET_HEADERS.length);
  const byKey = Object.fromEntries(report.rows.map((r) => [r.key, r]));

  assert.equal(byKey.yt_weekly_subscribers.value, 820);
  assert.equal(byKey.yt_weekly_subscribers.weeklyNetChange, 19);
  assert.ok(Math.abs(byKey.yt_weekly_subscribers.weeklyGrowthPct - (19 / 801) * 100) < 0.001);
  assert.ok(Math.abs(byKey.yt_weekly_subscribers.monthlyGrowthPct - (45 / 775) * 100) < 0.001);
  assert.equal(byKey.ig_weekly_followers.value, 1350);
  assert.equal(byKey.ig_weekly_followers.weeklyNetChange, 24);
  assert.ok(Math.abs(byKey.ig_weekly_followers.weeklyGrowthPct - (24 / 1326) * 100) < 0.001);
  assert.ok(Math.abs(byKey.ig_weekly_followers.monthlyGrowthPct - (50 / 1300) * 100) < 0.001);
  // IG podcast videoViews (1200) + YT podcast views (430) = 1630
  assert.equal(byKey.podcast_total_views.value, 1630);
  // YouTube API does not expose Reach/Impressions; honest null + measuredFallback
  assert.equal(byKey.podcast_yt_reach.value, null);
  assert.equal(byKey.podcast_yt_reach.measuredFallback, 430);
  assert.equal(byKey.podcast_yt_reach.status, "api_unavailable");
  // YouTube Shorts views in window = 910 (excludes old 3000)
  assert.equal(byKey.yt_shorts_views.value, 910);
  // Podcast shares (IG podcast = 18), saves (= 32), comments (= 14)
  assert.equal(byKey.podcast_shares.value, 18);
  assert.equal(byKey.podcast_ig_saves.value, 32);
  assert.equal(byKey.podcast_ig_comments.value, 14);
  // IG Reel reach across ALL Reels in window = 950 + 450 = 1400
  assert.equal(byKey.ig_reel_reach.value, 1400);
});
