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
