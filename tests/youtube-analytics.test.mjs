import { test } from "node:test";
import assert from "node:assert/strict";
import { parseIsoDurationSeconds, summarizeYouTubeChannel } from "../src/lib/youtube-analytics.js";

test("parseIsoDurationSeconds converts ISO-8601 durations accurately", () => {
  assert.equal(parseIsoDurationSeconds("PT45S"), 45);
  assert.equal(parseIsoDurationSeconds("PT1M15S"), 75);
  assert.equal(parseIsoDurationSeconds("PT1H2M3S"), 3723);
  assert.equal(parseIsoDurationSeconds("PT5M"), 300);
  assert.equal(parseIsoDurationSeconds("invalid"), 0);
});

test("summarizeYouTubeChannel aggregates Shorts vs Long and channel metrics", () => {
  const channelRaw = {
    id: "UC1234567890",
    snippet: {
      title: "Skillizee Official",
      customUrl: "@Skillizee",
      description: "AI learning",
    },
    statistics: {
      subscriberCount: "12500",
      viewCount: "480000",
      videoCount: "42",
      hiddenSubscriberCount: false,
    },
  };

  const videosRaw = [
    {
      id: "vid1",
      snippet: { title: "Quick Tip", publishedAt: "2026-03-01T10:00:00Z" },
      contentDetails: { duration: "PT50S" },
      statistics: { viewCount: "1000", likeCount: "80", commentCount: "20" },
    },
    {
      id: "vid2",
      snippet: { title: "Full Masterclass", publishedAt: "2026-02-25T10:00:00Z" },
      contentDetails: { duration: "PT12M30S" },
      statistics: { viewCount: "3000", likeCount: "150", commentCount: "50" },
    },
  ];

  const summary = summarizeYouTubeChannel(channelRaw, videosRaw);
  assert.equal(summary.channel.subscribers, 12500);
  assert.equal(summary.channel.totalViews, 480000);
  assert.equal(summary.channel.videoCount, 42);
  assert.equal(summary.recentSummary.videosAnalyzed, 2);
  assert.equal(summary.recentSummary.recentViews, 4000);
  assert.equal(summary.recentSummary.shortsCount, 1);
  assert.equal(summary.recentSummary.longCount, 1);
  assert.equal(summary.recentSummary.shortsAvgViews, 1000);
  assert.equal(summary.recentSummary.longAvgViews, 3000);
  // (80+20+150+50) / 4000 * 100 = 300 / 4000 * 100 = 7.5%
  assert.equal(summary.recentSummary.engagementRate, 7.5);
  assert.equal(summary.topVideos[0].id, "vid2");
});

import {
  rowsToObjects,
  summarizeV2DailyReport,
  summarizeTrafficSources,
} from "../src/lib/youtube/youtube-analytics-v2.js";

test("rowsToObjects and summarizeV2DailyReport aggregate 28d totals and 7d deltas", () => {
  const report = {
    columnHeaders: [
      { name: "day" },
      { name: "views" },
      { name: "estimatedMinutesWatched" },
      { name: "averageViewDuration" },
      { name: "averageViewPercentage" },
      { name: "subscribersGained" },
      { name: "subscribersLost" },
      { name: "likes" },
      { name: "comments" },
      { name: "shares" },
    ],
    rows: [
      // Prior 7 days (days 1..7)
      ...Array.from({ length: 7 }, (_, i) => [`2026-11-0${i + 1}`, 100, 200, 60, 50, 2, 1, 10, 2, 1]),
      // Last 7 days (days 8..14)
      ...Array.from({ length: 7 }, (_, i) => [`2026-11-${String(i + 8).padStart(2, "0")}`, 150, 300, 80, 60, 4, 1, 15, 3, 2]),
    ],
  };

  assert.equal(rowsToObjects(report).length, 14);
  const summary = summarizeV2DailyReport(report);
  assert.equal(summary.totals.views, 1750);
  assert.equal(summary.totals.minutesWatched, 3500);
  assert.equal(summary.totals.netSubscribers, 28);
  assert.equal(summary.weekly.views, 1050);
  assert.equal(summary.weekly.prevWeekViews, 700);
  assert.equal(summary.weekly.viewsDeltaPct, 50);
});

test("summarizeTrafficSources computes readable labels and share percentages", () => {
  const report = {
    columnHeaders: [
      { name: "insightTrafficSourceType" },
      { name: "views" },
      { name: "estimatedMinutesWatched" },
    ],
    rows: [
      ["SHORTS", 750, 400],
      ["YT_SEARCH", 250, 300],
    ],
  };
  const sources = summarizeTrafficSources(report);
  assert.equal(sources[0].label, "Shorts Feed");
  assert.equal(sources[0].sharePct, 75);
  assert.equal(sources[1].label, "YouTube Search");
  assert.equal(sources[1].sharePct, 25);
});
