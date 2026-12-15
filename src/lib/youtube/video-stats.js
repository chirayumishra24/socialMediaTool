/**
 * Pure merge of per-video Studio stats (fetchYouTubeVideoStats) onto the
 * upload list. No I/O — safe to import in the browser and in tests.
 */

/**
 * Attach per-video Studio stats to the upload list. A video YouTube returned
 * no row for gets 0 only when the query itself succeeded (YouTube omits
 * videos with no activity); if the query failed it stays null.
 */
export function attachVideoStats(videos = [], stats = null) {
  const list = Array.isArray(videos) ? videos : [];
  if (!stats?.connected) return list;
  const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return list.map((v) => {
    const row = stats.byId?.[v.id] || {};
    return {
      ...v,
      shares: stats.error ? null : finite(row.shares) ?? 0,
      impressions: stats.impressionsError ? null : finite(row.impressions) ?? 0,
      studioMinutesWatched: stats.error ? null : finite(row.minutesWatched),
      studioAvgViewPercentage: stats.error ? null : finite(row.avgViewPercentage),
    };
  });
}
