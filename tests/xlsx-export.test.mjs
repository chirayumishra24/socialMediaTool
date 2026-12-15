import { test } from "node:test";
import assert from "node:assert/strict";
import { crc32 } from "node:zlib";
import { buildXlsx, sanitizeSheetNames } from "../src/lib/export/xlsx-writer.js";
import { buildInstagramSheets, buildYouTubeSheets } from "../src/lib/export/analytics-workbook.js";

/** Minimal reader for the stored (uncompressed) ZIP that buildXlsx writes. */
function readZip(bytes) {
  const buf = Buffer.from(bytes);
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  assert.ok(eocd >= 0, "end of central directory present");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = {};
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    const localNameLen = buf.readUInt16LE(offset + 26);
    const dataStart = offset + 30 + localNameLen;
    const data = buf.subarray(dataStart, dataStart + size);
    assert.equal(method, 0);
    assert.equal(crc32(data) >>> 0, crc, `CRC matches for ${name}`);
    files[name] = data.toString("utf8");
    p += 46 + nameLen;
  }
  return files;
}

const sheetRows = (sheets, name) => sheets.find((s) => s.name === name)?.rows;
const findRow = (rows, label) => rows.find((r) => r[0] === label);

test("buildXlsx writes a valid package with one worksheet per sheet", () => {
  const files = readZip(
    buildXlsx([
      { name: "Summary", rows: [["Metric", "Value"], ["Followers", 2789], ["Note", 'A & B <"x">'], ["Empty", null]] },
      { name: "Posts", rows: [["Caption"], ["  café 🎓\nline two"]] },
    ])
  );
  for (const part of [
    "[Content_Types].xml",
    "_rels/.rels",
    "xl/workbook.xml",
    "xl/_rels/workbook.xml.rels",
    "xl/styles.xml",
    "xl/worksheets/sheet1.xml",
    "xl/worksheets/sheet2.xml",
  ]) {
    assert.ok(files[part], `${part} present`);
  }
  assert.match(files["xl/workbook.xml"], /<sheet name="Summary" sheetId="1" r:id="rId1"\/>/);
  assert.match(files["xl/workbook.xml"], /<sheet name="Posts" sheetId="2" r:id="rId2"\/>/);

  const s1 = files["xl/worksheets/sheet1.xml"];
  assert.match(s1, /<c r="A1" t="inlineStr" s="1">/, "header row is styled");
  assert.match(s1, /<c r="B2"><v>2789<\/v><\/c>/, "numbers are numeric cells");
  assert.match(s1, /A &amp; B &lt;&quot;x&quot;&gt;/, "text is XML-escaped");
  assert.doesNotMatch(s1, /r="B4"/, "null leaves the cell empty, never 0");
  assert.match(s1, /state="frozen"/, "header row is frozen");

  assert.match(files["xl/worksheets/sheet2.xml"], /<t xml:space="preserve">  café 🎓\nline two<\/t>/);
});

test("sanitizeSheetNames keeps Excel's 31-char, no-special-char, unique rule", () => {
  assert.deepEqual(
    sanitizeSheetNames(["Posts", "posts", "a/b:c*d?[e]", "x".repeat(40), ""]),
    ["Posts", "posts (2)", "a b c d  e", "x".repeat(31), "Sheet5"]
  );
});

const igPosts = [
  { id: "1", caption: "Ideathon #skillizee #ccis", contentType: "Reel / Video", likes: 100, comments: 10, timestamp: "2026-12-08T10:00:00+0000", hashtags: ["#skillizee", "#ccis"], url: "https://instagram.com/p/1", views: null, reach: null, saves: null, shares: null },
  { id: "2", caption: "Internship #skillizee", contentType: "Carousel", likes: 40, comments: 2, timestamp: "2026-12-01T10:00:00+0000", hashtags: ["#skillizee"], url: "https://instagram.com/p/2", views: null, reach: null, saves: null, shares: null },
];

test("Instagram workbook labels missing account insights instead of writing zeros", () => {
  const sheets = buildInstagramSheets({
    accountName: "CCIS",
    handle: "ccisjaipur.official",
    overview: null,
    posts: igPosts,
    followers: 2789,
    exportedAt: "2026-12-12T09:00:00.000Z",
  });
  const summary = sheetRows(sheets, "Summary");
  const views = findRow(summary, "Views");
  assert.equal(views[1], "Not available");
  assert.equal(views[2], "Not available");
  assert.match(views[3], /not connected/i);
  assert.equal(findRow(summary, "Posts analysed")[1], 2);

  const posts = sheetRows(sheets, "Posts");
  assert.equal(posts.length, 3, "header + one row per post");
  assert.ok(!posts[0].includes("Views"), "all-null per-post columns are left out");
  assert.equal(posts[1][1], "Reels");
  assert.equal(posts[1][4], 110, "interactions = likes + comments");

  assert.ok(!sheets.some((s) => /heatmap|best time/i.test(s.name)), "synthesized heatmap is never exported");
});

test("Instagram workbook exports measured 7d/28d account insights and follower trend", () => {
  const overview = {
    connected: true,
    username: "skillizee.io",
    followers: 5000,
    following: 120,
    mediaCount: 300,
    followerGrowth: { weeklyGrowth: 20, weeklyGrowthPct: 0.4, monthlyGrowth: 80, monthlyGrowthPct: 1.6, series: [{ date: "2026-12-10T08:00:00+0000", followers: 4990 }] },
    windows: {
      week: { views: 1200, reach: 800, accountsEngaged: 90, totalInteractions: 150, profileViews: 40 },
      month: { views: 5000, reach: 3000, accountsEngaged: 300, totalInteractions: 600, profileViews: null, saves: 12, shares: 9, websiteClicks: 3 },
    },
    demographics: { topCities: [{ name: "Jaipur", count: 900 }], topCountries: [], topAgeGender: [] },
  };
  const sheets = buildInstagramSheets({ accountName: "SkilliZee", handle: "skillizee.io", overview, posts: igPosts, followers: 5000, exportedAt: "2026-12-12T09:00:00.000Z" });
  const summary = sheetRows(sheets, "Summary");
  assert.deepEqual(findRow(summary, "Views").slice(1, 3), [1200, 5000]);
  assert.deepEqual(findRow(summary, "Profile visits").slice(1, 3), [40, "Not available"]);
  assert.match(findRow(summary, "Views")[3], /Measured/);
  assert.deepEqual(sheetRows(sheets, "Follower trend")[1], ["2026-12-10", 4990]);
  assert.deepEqual(sheetRows(sheets, "Audience")[1], ["City", "Jaipur", 900]);
});

test("YouTube workbook exports channel, uploads and Studio data, labelling a missing Studio link", () => {
  const data = {
    channel: { title: "SkilliZee", handle: "@skillizee", subscribers: 1500, totalViews: 90000, videoCount: 60, url: "https://youtube.com/@skillizee" },
    recentSummary: { videosAnalyzed: 2, recentViews: 300, recentLikes: 20, recentComments: 4, avgViewsPerVideo: 150, engagementRate: 8, shortsCount: 1, longCount: 1, shortsAvgViews: 200, longAvgViews: 100 },
    recentVideos: [
      { id: "a", title: "Podcast ep 1", publishedAt: "2026-12-05T10:00:00Z", url: "https://youtube.com/watch?v=a", durationSeconds: 1800, isShort: false, views: 100, likes: 8, comments: 2, engagementRate: 10 },
      { id: "b", title: "Short", publishedAt: "2026-12-06T10:00:00Z", url: "https://youtube.com/watch?v=b", durationSeconds: 40, isShort: true, views: 200, likes: 12, comments: 2, engagementRate: 7 },
    ],
    v2: { connected: false, error: "Not connected" },
  };
  const offline = buildYouTubeSheets({ accountName: "SkilliZee", data, exportedAt: "2026-12-12T09:00:00.000Z" });
  const summary = sheetRows(offline, "Summary");
  assert.equal(findRow(summary, "Subscribers")[1], 1500);
  assert.equal(findRow(summary, "Watch time (hours)")[1], "Not available");
  assert.match(findRow(summary, "Watch time (hours)")[3], /not connected/i);
  assert.equal(sheetRows(offline, "Videos").length, 3);
  assert.equal(sheetRows(offline, "Videos")[1][2], "Short", "newest upload first");
  assert.equal(sheetRows(offline, "Daily (Studio)"), undefined, "no empty Studio sheets");

  const online = buildYouTubeSheets({
    accountName: "SkilliZee",
    data: {
      ...data,
      v2: {
        connected: true,
        window: { startDate: "2026-11-14", endDate: "2026-12-11", days: 28 },
        overview: {
          totals: { views: 4000, hoursWatched: 120.5, avgViewDurationSec: 95, avgViewPercentage: 41.2, subsGained: 30, subsLost: 5, netSubscribers: 25, likes: 200, comments: 40, shares: 15 },
          weekly: { views: 900, hoursWatched: 30, netSubscribers: 6, viewsDeltaPct: 12.5 },
          dailySeries: [{ date: "2026-12-11", views: 150, minutesWatched: 300, avgViewDuration: 90, avgViewPct: 40, subsGained: 2, subsLost: 0, netSubscribers: 2, likes: 8, comments: 1, shares: 1 }],
        },
        trafficSources: [{ label: "YouTube Search", views: 1000, minutesWatched: 2000, sharePct: 25 }],
        countries: [{ country: "IN", views: 3500, minutesWatched: 7000 }],
        demographics: [{ ageGroup: "18-24", gender: "male", viewerPercentage: 30 }],
        topVideosByWatchTime: [{ title: "Podcast ep 1", views: 100, minutesWatched: 900, avgViewDurationSec: 540, avgViewPercentage: 30, subsGained: 4, url: "https://youtube.com/watch?v=a" }],
      },
    },
    exportedAt: "2026-12-12T09:00:00.000Z",
  });
  const s2 = sheetRows(online, "Summary");
  assert.deepEqual(findRow(s2, "Watch time (hours)").slice(1, 3), [30, 120.5]);
  assert.match(findRow(s2, "Watch time (hours)")[3], /2026-11-14 → 2026-12-11/);
  assert.equal(sheetRows(online, "Daily (Studio)")[1][0], "2026-12-11");
  assert.deepEqual(sheetRows(online, "Traffic sources")[1], ["YouTube Search", 1000, 2000, 25]);
  assert.ok(sheetRows(online, "Countries") && sheetRows(online, "Demographics") && sheetRows(online, "Top by watch time"));
});

test("Instagram summary for a selected week puts every measured value, saves and shares included, in the week column", () => {
  const overview = {
    connected: true,
    followers: 3000,
    followerGrowth: { weeklyGrowth: 1, monthlyGrowth: 2, series: [] },
    selectedWeek: { startDate: "2026-12-07", endDate: "2026-12-13", followerNetGrowth: 14, followerGrowthPct: 0.47 },
    windows: {
      week: { views: 9000, reach: 4000, accountsEngaged: 300, totalInteractions: 2384, profileViews: 1489, saves: 57, shares: 31, websiteClicks: null },
      month: null,
    },
  };
  const sheets = buildInstagramSheets({ accountName: "CCWS", handle: "ccws", overview, posts: igPosts, followers: 3000, exportedAt: "2026-12-15T09:00:00.000Z" });
  const summary = sheetRows(sheets, "Summary");
  assert.equal(summary[0][1], "Selected week (2026-12-07 → 2026-12-13)");
  assert.deepEqual(findRow(summary, "Saves").slice(1, 3), [57, null]);
  assert.deepEqual(findRow(summary, "Shares").slice(1, 3), [31, null]);
  assert.equal(findRow(summary, "Website clicks")[1], "Not available");
  assert.equal(findRow(summary, "Follower net change")[1], 14, "the week's own follower change, not the rolling 7 days");
});

test("YouTube summary for a selected week puts Studio likes, comments and shares in the week column", () => {
  const sheets = buildYouTubeSheets({
    accountName: "CCWS",
    data: {
      channel: { title: "CCWS", subscribers: 900 },
      v2: {
        connected: true,
        window: { startDate: "2026-12-07", endDate: "2026-12-13", days: 7, selectedWeek: true },
        overview: { totals: { views: 700, likes: 40, comments: 6, shares: 9, hoursWatched: 12 }, weekly: { views: 700 }, dailySeries: [] },
      },
    },
    exportedAt: "2026-12-15T09:00:00.000Z",
  });
  const summary = sheetRows(sheets, "Summary");
  assert.equal(summary[0][1], "Selected week (2026-12-07 → 2026-12-13)");
  assert.deepEqual(findRow(summary, "Likes").slice(1, 3), [40, null]);
  assert.deepEqual(findRow(summary, "Comments").slice(1, 3), [6, null]);
  assert.deepEqual(findRow(summary, "Shares").slice(1, 3), [9, null]);
  assert.equal(findRow(summary, "Views change vs previous 7 days %")[1], "Not available");
});
