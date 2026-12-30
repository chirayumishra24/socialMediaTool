import test from "node:test";
import assert from "node:assert/strict";
import { addMissingBranches } from "../src/lib/target-report.js";
import { podcastBlock } from "../src/lib/target-report-view.js";
import { parseTargetDashboardCsv, splitSheetRows } from "../src/lib/targets-sheet.js";
import {
  podcastSheetRows, podcastTargetRows,
  PODCAST_CHANNELS, buildPodcastReport, isPodcastClip, isPodcastPlaylist, podcastsOf, readSince, validatePodcastSchool,
} from "../src/lib/podcast-report.js";

const [GROUP, CCIS] = PODCAST_CHANNELS;
const WINDOWS = { week: { startDate: "2026-11-30", endDate: "2026-12-06" }, month: { startDate: "2026-11-01", endDate: "2026-11-30" } };
const video = (id, title, date, durationSeconds = 300, views = 100) => ({
  id, title, publishedAt: `${date}T06:00:00Z`, durationSeconds, views, likes: 10, comments: 1, url: `https://youtube.com/watch?v=${id}`,
});

test("podcasts are found by title or playlist, and get a school only when one is named", () => {
  const playlists = [{ title: "CCHS Podcast", videoIds: ["listed"] }, { title: "SpeakSpace", videoIds: ["listed", "talk", "ccws"] }];
  const found = podcastsOf(GROUP, [
    video("ccws", "The Court Podcast | Episode 7; From CCWS to the stage", "2026-12-05"),
    video("cchs", "The Court Podcast | Episode 6; From CCHS to work", "2026-11-21"),
    video("minds", "Lil' Minds, Bigg Talks! | Season 3", "2026-11-18"),
    video("listed", "The Court Podcast | Episode 4; Logic", "2026-11-10"),
    video("talk", "A Conversation with a guest", "2026-11-09"),
    video("both", "Podcast: CCWS meets CCHS", "2026-11-08"),
    video("picked", "Podcast | Episode 5", "2026-11-07"),
    video("other", "Annual Function | Grade 2 | CCWS", "2026-11-06"),
    video("premiere", "Podcast | Episode 9 at CCWS", "2026-12-06", 0),
  ], playlists, { picked: "ccws", cchs: "playbox" });
  assert.deepEqual(found.map((p) => [p.id, p.school]), [
    ["ccws", "ccws"], ["cchs", "playbox"], ["minds", "playbox"], ["listed", "cchs"], ["talk", null], ["both", null], ["picked", "ccws"],
  ]);
  // The CCIS channel has one school, so its podcasts need no name.
  const ccis = podcastsOf(CCIS, [video("one", "School Podcast | Episode 1", "2026-12-05"), video("no", "Pottery Workshop at CCIS", "2026-12-04")], []);
  assert.deepEqual(ccis.map((p) => [p.id, p.school]), [["one", "ccis"]]);
});

test("a teaser that names no school follows its episode, also when an admin picked it", () => {
  const videos = [
    video("full", "The Court Podcast | Episode 5; The truth", "2026-10-28"),
    video("soon", "Episode 5; The Court Podcast | Coming Soon", "2026-10-27", 24),
    video("old", "Speakspace | Episode 5 Coming soon", "2026-06-01", 24),
    video("nonumber", "Podcast bloopers", "2026-10-29", 24),
  ];
  const schools = (chosen) => podcastsOf(GROUP, videos, [], chosen).map((p) => p.school);
  assert.deepEqual(schools({}), [null, null, null, null]);
  assert.deepEqual(schools({ full: "cchs" }), ["cchs", "cchs", null, null]);
  assert.deepEqual(schools({ full: "cchs", soon: "ccws" }), ["cchs", "ccws", null, null]);
});

test("teasers are told from episodes", () => {
  const clip = (title, durationSeconds) => isPodcastClip({ title, durationSeconds });
  assert.equal(clip("Episode 8 | Coming Soon", 24), true);
  assert.equal(clip("Episode 6 | OUT NOW!", 65), true);
  assert.equal(clip("Lil' Minds, Bigg Talks | Episode 3", 126), false);
  assert.equal(clip("Episode 9 out now", 600), false);
  assert.equal(isPodcastPlaylist({ snippet: { title: "Shows" }, status: { podcastStatus: "enabled" } }), true);
  assert.equal(isPodcastPlaylist({ snippet: { title: "SpeakSpace" }, status: {} }), true);
  assert.equal(isPodcastPlaylist({ snippet: { title: "SPORTS" }, status: {} }), false);
});

test("the section counts episodes per school, keeps teasers apart and adds them up", () => {
  const group = podcastsOf(GROUP, [
    video("a", "Podcast Episode 7 CCWS", "2026-12-05", 300, 660),
    video("b", "Podcast Episode 7 CCWS Coming Soon", "2026-12-03", 20, 625),
    video("c", "Podcast Episode 6 CCHS", "2026-11-21", 600, 1456),
    video("d", "Podcast Episode 6 CCHS, Part 2", "2026-11-24", 500, 451),
  ], []);
  const load = (podcasts, since = null) => [{ channel: GROUP, podcasts, since }, { channel: CCIS, podcasts: [], since: null }];
  const report = buildPodcastReport(load(group), WINDOWS);
  assert.deepEqual(report.rows.map((r) => r.label), ["CCWS", "CCHS", "Playbox", "CCIS"]);
  assert.deepEqual(report.rows[0].weekly, { episodes: 1, views: 660, likes: 10, comments: 1, clips: 1 });
  assert.deepEqual(report.rows[1].monthly, { episodes: 2, views: 1907, likes: 20, comments: 2, clips: 0 });
  assert.equal(report.rows[3].weekly.episodes, 0);
  assert.deepEqual(report.total.monthly, report.rows[1].monthly);
  assert.deepEqual(report.items.weekly.map((p) => p.id), ["a", "b"]);

  const unset = buildPodcastReport(load(podcastsOf(GROUP, [video("e", "Podcast Episode 5", "2026-11-10")], [])), WINDOWS);
  assert.deepEqual(unset.rows.at(-1).label, "School not set");
  assert.equal(unset.total.monthly.episodes, 1);

  // A list cut short before the month began must not pass for a full count.
  const cut = buildPodcastReport(load(group, "2026-11-20"), WINDOWS);
  assert.deepEqual([cut.rows[0].weekly.episodes, cut.rows[1].monthly, cut.total.monthly, cut.rows[3].monthly.episodes], [1, null, null, 0]);
  const failed = buildPodcastReport(load(null), WINDOWS);
  assert.deepEqual([failed.rows[0].weekly, failed.rows[3].weekly.episodes, failed.total.weekly, failed.unreadable], [null, 0, null, [GROUP.name]]);
});

test("podcast targets in the sheet reach the podcasts and never a school's own rows", () => {
  const { rows, podcastRows } = splitSheetRows(parseTargetDashboardCsv([
    ",Brand,Metric,Weekly Target,Monthly Target",
    ",CCIS - YouTube,Views,1500,8000-10000",
    ",Podcast - CCWS,Episodes,1,4", ",,Views,1k,3k",
    ",CCHS Podcast - YouTube,Episodes,,2",
    ",Podcast - All,Views,2000,5000",
    ",Podcast - CCSH,Views,1,1", ",Podcast - CCIS,Subscribers,5,20",
  ].join("\n")));
  assert.deepEqual(rows.map((r) => r.id), ["ccis__youtube__views"]);
  // CCWS has no rows of its own here, so it still follows the CCIS targets.
  assert.equal(addMissingBranches(rows).find((r) => r.id === "ccws__youtube__views").weekly.display, "1500");

  const podcasts = podcastsOf(GROUP, [
    video("a", "Podcast Episode 7 CCWS", "2026-12-05", 300, 660),
    video("c", "Podcast Episode 6 CCHS", "2026-11-21", 600, 1907),
  ], []);
  const loaded = [{ channel: GROUP, podcasts, since: null }, { channel: CCIS, podcasts: [], since: null }];
  const report = buildPodcastReport(loaded, WINDOWS, podcastRows);
  const [ccws, cchs, playbox] = report.rows;
  assert.deepEqual(ccws.targets.weekly, {
    episodes: { target: "1", difference: 0, status: "achieved" }, views: { target: "1k", difference: -340, status: "behind" },
  });
  assert.deepEqual(cchs.targets, { weekly: {}, monthly: { episodes: { target: "2", difference: -1, status: "behind" } } });
  assert.deepEqual(playbox.targets, { weekly: {}, monthly: {} });
  assert.deepEqual(report.total.targets.monthly.views, { target: "5000", difference: -3093, status: "behind" });
  assert.deepEqual(report.unknownTargets, ["Podcast - CCSH: Views", "Podcast - CCIS: Subscribers"]);

  const back = podcastSheetRows(report, podcastRows);
  assert.deepEqual(back.map((r) => [r.brand, r.metric, r.weekly, r.monthly]), [
    ["Podcast - CCWS", "Episodes", 1, 0], ["Podcast - CCWS", "Views", 660, 0],
    ["CCHS Podcast - YouTube", "Episodes", 0, 1], ["Podcast - All", "Views", 660, 1907],
  ]);
  assert.equal(podcastSheetRows({ error: "Down" }, podcastRows.slice(0, 1))[0].weekly, null);
});

test("podcast targets set for the dates win over the sheet's, and the section lays them out by metric", () => {
  const sheet = parseTargetDashboardCsv(",Brand,Metric,Weekly Target,Monthly Target\n,Podcast - CCWS,Views,1k,3k");
  const set = { weekly: { podcast__ccws__views: "600", podcast__total__episodes: "2" }, monthly: { podcast__cchs__likes: "50" } };
  const targets = podcastTargetRows(sheet, set);
  assert.equal(targets.length, 5 * 4);
  const of = (id) => targets.find((t) => t.id === id);
  assert.deepEqual([of("podcast__ccws__views").weekly.min, of("podcast__ccws__views").monthly.display, of("podcast__playbox__views").weekly.display], [600, "3k", ""]);
  assert.equal(podcastTargetRows(sheet).find((t) => t.id === "podcast__ccws__views").weekly.display, "1k");

  const podcasts = podcastsOf(GROUP, [video("a", "Podcast Episode 7 CCWS", "2026-12-05", 300, 660), video("t", "Podcast Episode 7 CCWS Coming Soon", "2026-12-03", 20)], []);
  const report = buildPodcastReport([{ channel: GROUP, podcasts, since: "2026-11-20" }, { channel: CCIS, podcasts: [], since: null }], WINDOWS, sheet, set);
  assert.deepEqual(report.total.targets.weekly.episodes, { target: "2", difference: -1, status: "behind" });

  const ccws = podcastBlock(report.rows[0]);
  assert.deepEqual(ccws.rows.map((r) => [r.metricLabel, r.weekly.value, r.targets.weekly, r.weekly.difference, r.weekly.progress.status]), [
    ["Episodes", 1, "", null, "qualitative"], ["Views", 660, "600", 60, "achieved"], ["Likes", 10, "", null, "qualitative"],
    ["Comments", 1, "", null, "qualitative"], ["Teasers", 1, "", null, "qualitative"],
  ]);
  // The month wasn't fully read: its target still shows, without a result.
  assert.deepEqual([ccws.missing, ccws.met], [{ weekly: false, monthly: true }, { weekly: { met: 1, of: 1 }, monthly: null }]);
  assert.equal(ccws.rows[1].targets.monthly, "3k");
  assert.deepEqual(podcastBlock(report.rows[0], { belowOnly: true }).rows, []);
  assert.deepEqual(podcastBlock({ ...report.total }, { belowOnly: true }).rows.map((r) => r.id), ["episodes"]);
});

test("readSince and validatePodcastSchool", () => {
  assert.equal(readSince([video("a", "", "2026-12-05")], 50), null);
  assert.equal(readSince([video("a", "", "2026-12-05"), video("b", "", "2026-12-01")], 2), "2026-12-01");
  assert.deepEqual(validatePodcastSchool({ videoId: "abcDEF123_-", school: "cchs" }).value, { videoId: "abcDEF123_-", school: "cchs" });
  assert.ok(validatePodcastSchool({ videoId: "../users/x", school: "cchs" }).error);
  assert.ok(validatePodcastSchool({ videoId: "abcDEF123_-", school: "nope" }).error);
  assert.ok(validatePodcastSchool(null).error);
});
