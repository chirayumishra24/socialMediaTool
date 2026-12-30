/** Fetches the podcasts for /report and shared links. Public YouTube numbers, read-only. */
import { fetchPodcastPlaylists, fetchYouTubeChannelAnalytics } from "./youtube-analytics";
import { PODCAST_CHANNELS, buildPodcastReport, isPodcastPlaylist, podcastSheetRows, podcastsOf, readSince } from "./podcast-report";
import { getPodcastSchools } from "./podcast-store";
import { getTargetsFor } from "./report-targets-store";
import { loadTargetSheetCached } from "./targets-sheet";

const CACHE_TTL_MS = 15 * 60 * 1000;
const VIDEO_LIMIT = 50; // what fetchYouTubeChannelAnalytics reads
const cache = new Map();

async function loadChannel(channel, { force, maxAgeMs }) {
  const hit = cache.get(channel.id);
  if (!force && hit && Date.now() - hit.at < maxAgeMs) return hit.data;
  const [analytics, playlists] = await Promise.all([
    fetchYouTubeChannelAnalytics(channel.id),
    fetchPodcastPlaylists(channel.id, isPodcastPlaylist),
  ]);
  const data = { videos: analytics.recentVideos, playlists };
  cache.set(channel.id, { at: Date.now(), data });
  return data;
}

/** Never throws: without the podcasts the rest of the report must still open. */
export async function loadPodcastReport(windows, { force = false, maxAgeMs = CACHE_TTL_MS } = {}) {
  let chosen, sheet, set;
  try {
    [chosen, sheet, set] = await Promise.all([getPodcastSchools(), loadTargetSheetCached(force), getTargetsFor(windows)]);
  } catch (err) {
    console.error("[Podcasts] Reading the chosen schools or the targets failed:", err);
    return { error: "The podcasts couldn't be loaded. Please try again in a few minutes." };
  }
  const loaded = await Promise.all(
    PODCAST_CHANNELS.map(async (channel) => {
      try {
        const { videos, playlists } = await loadChannel(channel, { force, maxAgeMs });
        return { channel, podcasts: podcastsOf(channel, videos, playlists, chosen), since: readSince(videos, VIDEO_LIMIT) };
      } catch (err) {
        console.error(`[Podcasts] ${channel.name}:`, err.message);
        return { channel, podcasts: null, since: null };
      }
    })
  );
  return buildPodcastReport(loaded, windows, sheet.podcastRows, set);
}

/** Results for the sheet's podcast rows; nothing is fetched when it has none. */
export async function loadPodcastSheetRows(windows, { force = false } = {}) {
  const { podcastRows } = await loadTargetSheetCached(false);
  return podcastRows.length ? podcastSheetRows(await loadPodcastReport(windows, { force }), podcastRows) : [];
}
