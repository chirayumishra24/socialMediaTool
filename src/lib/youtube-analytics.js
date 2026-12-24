/**
 * YouTube Channel Analytics via YouTube Data API v3.
 *
 * Fetches measured channel statistics and recent video performance
 * (subscribers, total views, video counts, Shorts vs Long breakdown).
 */

const YT_API = "https://www.googleapis.com/youtube/v3";

/** Parse ISO-8601 duration (e.g. PT1M15S) into total seconds. */
export function parseIsoDurationSeconds(iso = "") {
  const m = String(iso).match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
}

/** Pure normalizer + aggregator for channel & video metrics (zero invented numbers). */
export function summarizeYouTubeChannel(channelRaw, videosRaw = []) {
  const snippet = channelRaw?.snippet || {};
  const stats = channelRaw?.statistics || {};
  const videos = (Array.isArray(videosRaw) ? videosRaw : []).map((v) => {
    const s = v.snippet || {};
    const st = v.statistics || {};
    const seconds = parseIsoDurationSeconds(v.contentDetails?.duration || "");
    const views = Number(st.viewCount || 0);
    const likes = Number(st.likeCount || 0);
    const comments = Number(st.commentCount || 0);
    return {
      id: v.id,
      title: s.title || "",
      publishedAt: s.publishedAt || null,
      thumbnail: s.thumbnails?.medium?.url || s.thumbnails?.default?.url || "",
      url: `https://youtube.com/watch?v=${v.id}`,
      durationSeconds: seconds,
      isShort: seconds > 0 && seconds <= 60,
      views,
      likes,
      comments,
      engagementRate: views > 0 ? ((likes + comments) / views) * 100 : 0,
    };
  });

  const shorts = videos.filter((v) => v.isShort);
  const longs = videos.filter((v) => !v.isShort);
  const sum = (list, key) => list.reduce((acc, item) => acc + (Number(item[key]) || 0), 0);
  const avg = (list, key) => (list.length ? Math.round(sum(list, key) / list.length) : null);

  const recentViews = sum(videos, "views");
  const recentLikes = sum(videos, "likes");
  const recentComments = sum(videos, "comments");

  return {
    channel: {
      id: channelRaw?.id || "",
      title: snippet.title || "",
      handle: snippet.customUrl || "",
      description: snippet.description || "",
      thumbnail: snippet.thumbnails?.medium?.url || snippet.thumbnails?.default?.url || "",
      subscribers: stats.hiddenSubscriberCount ? null : Number(stats.subscriberCount || 0),
      totalViews: Number(stats.viewCount || 0),
      videoCount: Number(stats.videoCount || 0),
      url: snippet.customUrl
        ? `https://youtube.com/${snippet.customUrl}`
        : `https://youtube.com/channel/${channelRaw?.id || ""}`,
    },
    recentSummary: {
      videosAnalyzed: videos.length,
      recentViews,
      recentLikes,
      recentComments,
      avgViewsPerVideo: avg(videos, "views"),
      engagementRate: recentViews > 0 ? ((recentLikes + recentComments) / recentViews) * 100 : null,
      shortsCount: shorts.length,
      longCount: longs.length,
      shortsAvgViews: avg(shorts, "views"),
      longAvgViews: avg(longs, "views"),
    },
    recentVideos: videos,
    topVideos: [...videos].sort((a, b) => b.views - a.views).slice(0, 8),
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchJson(url) {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    throw new Error(data?.error?.message || `YouTube API request failed (${res.status})`);
  }
  return data;
}

/**
 * The channel's playlists that `keep` accepts, each with its video ids.
 * @returns {Promise<{ title: string, videoIds: string[] }[]>}
 */
export async function fetchPodcastPlaylists(channelId, keep, apiKey = process.env.YOUTUBE_API_KEY) {
  if (!apiKey) throw new Error("YOUTUBE_API_KEY is not configured.");
  const pages = async (path, params) => {
    const items = [];
    let pageToken = "";
    do {
      const query = new URLSearchParams({ ...params, maxResults: "50", key: apiKey, ...(pageToken && { pageToken }) });
      const res = await fetchJson(`${YT_API}/${path}?${query}`);
      items.push(...(res.items || []));
      pageToken = res.nextPageToken || "";
    } while (pageToken && items.length < 500);
    return items;
  };
  const playlists = (await pages("playlists", { part: "snippet,status", channelId })).filter(keep);
  return Promise.all(
    playlists.map(async (p) => ({
      title: p.snippet?.title || "",
      videoIds: (await pages("playlistItems", { part: "contentDetails", playlistId: p.id })).map((i) => i.contentDetails?.videoId).filter(Boolean),
    }))
  );
}

/**
 * Fetch measured YouTube channel analytics by `@handle`, `UC...` channel ID,
 * or channel name.
 */
export async function fetchYouTubeChannelAnalytics(channelInput, apiKey = process.env.YOUTUBE_API_KEY) {
  if (!apiKey) {
    throw new Error("YOUTUBE_API_KEY is not configured.");
  }
  const query = String(channelInput || "").trim();
  if (!query) {
    throw new Error("YouTube channel handle or ID is required.");
  }

  let channelItem = null;
  const baseParams = new URLSearchParams({
    part: "snippet,statistics,contentDetails",
    key: apiKey,
  });

  if (/^UC[\w-]{10,}$/.test(query)) {
    baseParams.set("id", query);
    const res = await fetchJson(`${YT_API}/channels?${baseParams}`);
    channelItem = res.items?.[0] || null;
  } else {
    const handle = query.startsWith("@") ? query : `@${query.replace(/^https?:\/\/(www\.)?youtube\.com\//i, "").replace(/\/.*$/, "")}`;
    baseParams.set("forHandle", handle);
    const res = await fetchJson(`${YT_API}/channels?${baseParams}`).catch(() => null);
    channelItem = res?.items?.[0] || null;

    if (!channelItem) {
      const searchUrl = new URL(`${YT_API}/search`);
      searchUrl.searchParams.set("part", "snippet");
      searchUrl.searchParams.set("q", query);
      searchUrl.searchParams.set("type", "channel");
      searchUrl.searchParams.set("maxResults", "1");
      searchUrl.searchParams.set("key", apiKey);
      const searchRes = await fetchJson(searchUrl.toString());
      const foundId = searchRes.items?.[0]?.snippet?.channelId;
      if (foundId) {
        const byId = new URLSearchParams({
          part: "snippet,statistics,contentDetails",
          id: foundId,
          key: apiKey,
        });
        const detail = await fetchJson(`${YT_API}/channels?${byId}`);
        channelItem = detail.items?.[0] || null;
      }
    }
  }

  if (!channelItem) {
    throw new Error(`YouTube channel "${query}" was not found.`);
  }

  const uploadsPlaylistId = channelItem.contentDetails?.relatedPlaylists?.uploads;
  const totalUploads = Number(channelItem.statistics?.videoCount || 0);
  let videoItems = [];

  if (uploadsPlaylistId && totalUploads > 0) {
    try {
      const plUrl = new URL(`${YT_API}/playlistItems`);
      plUrl.searchParams.set("part", "contentDetails");
      plUrl.searchParams.set("playlistId", uploadsPlaylistId);
      plUrl.searchParams.set("maxResults", "50");
      plUrl.searchParams.set("key", apiKey);

      const plData = await fetchJson(plUrl.toString());
      const videoIds = (plData.items || [])
        .map((i) => i.contentDetails?.videoId)
        .filter(Boolean);

      if (videoIds.length > 0) {
        const vidUrl = new URL(`${YT_API}/videos`);
        vidUrl.searchParams.set("part", "snippet,statistics,contentDetails");
        vidUrl.searchParams.set("id", videoIds.join(","));
        vidUrl.searchParams.set("key", apiKey);
        const vidData = await fetchJson(vidUrl.toString());
        videoItems = vidData.items || [];
      }
    } catch (err) {
      // Channels with hidden/empty uploads playlist return 404 from playlistItems
      if (!String(err?.message || "").includes("cannot be found")) {
        throw err;
      }
    }
  }

  return summarizeYouTubeChannel(channelItem, videoItems);
}
