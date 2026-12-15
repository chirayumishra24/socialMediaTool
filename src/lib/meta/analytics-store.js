/**
 * Skilizee — Analytics Snapshot Storage
 *
 * Persists point-in-time analytics snapshots in Firestore
 * for week-over-week trending and historical AI analysis.
 */

import { assertAccountId } from "../accounts.js";
import { historyDocId, isDateKey } from "./history-utils.js";
import { storyDocId } from "./stories-utils.js";

const SNAPSHOTS_COLLECTION = "analytics_snapshots";
// Daily history: Instagram shares analytics_snapshots (ids `daily_…`, which
// getRecentSnapshots never scans); YouTube has its own collection.
const HISTORY_COLLECTIONS = { instagram: SNAPSHOTS_COLLECTION, youtube: "youtube_snapshots" };
const HISTORY_MAX_DAYS = 400;
// Instagram Stories, saved while live (Meta drops them after 24 hours).
const STORIES_COLLECTION = "story_snapshots";
const POST_PERFORMANCE_COLLECTION = "post_performance_log";

// How far back the document-id range scans. Snapshots are written at most once
// per account per day, so this bounds a read to ~120 documents worst case.
const SNAPSHOT_LOOKBACK_DAYS = 120;

let firestoreDb = null;

export async function getFirestore() {
  if (firestoreDb) return firestoreDb;

  try {
    const { getApps, getApp, initializeApp, cert } = await import("firebase-admin/app");
    const { getFirestore: getFs } = await import("firebase-admin/firestore");

    const projectId = process.env.FIREBASE_PROJECT_ID;
    const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const privateKey = process.env.FIREBASE_PRIVATE_KEY;

    if (!projectId || !clientEmail || !privateKey) return null;

    const apps = getApps();
    const app = apps.length > 0 ? getApp() : initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey: privateKey.replace(/\\n/g, "\n"),
      }),
    });

    firestoreDb = getFs(app);
    return firestoreDb;
  } catch {
    return null;
  }
}

// In-memory fallback
let memorySnapshots = [];
let memoryPostLogs = {};

// ─── Firestore-safe shaping ────────────────────────────────────

/**
 * Rank a { name: count } breakdown into a Firestore-storable array of maps.
 * @param {object} breakdown
 * @param {number} limit
 * @returns {Array<{name: string, count: number}>}
 */
export function rankBreakdown(breakdown, limit = 10) {
  return Object.entries(breakdown || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count: Number(count) || 0 }));
}

/**
 * Make a value safe to write to Firestore.
 *
 * Firestore rejects `undefined` and cannot store an array inside an array.
 * A single bad leaf fails the entire document write, so normalize defensively:
 * a nested array is wrapped as { values: [...] } rather than dropped.
 */
export function toFirestoreSafe(value) {
  if (value === undefined) return null;
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();

  if (Array.isArray(value)) {
    return value.map((item) =>
      Array.isArray(item) ? { values: item.map(toFirestoreSafe) } : toFirestoreSafe(item)
    );
  }

  const out = {};
  for (const [key, val] of Object.entries(value)) {
    if (val === undefined) continue;
    out[key] = toFirestoreSafe(val);
  }
  return out;
}

// ─── Daily history ─────────────────────────────────────────────

let memoryHistory = {};

function historyCollection(platform) {
  const name = HISTORY_COLLECTIONS[platform];
  if (!name) throw new Error(`Unknown history platform "${platform}"`);
  return name;
}

/**
 * Save one day's history record. Merges, so a backfill that omits a field
 * (e.g. follower totals, which only exist "as of now") never erases it.
 * @param {"instagram"|"youtube"} platform
 * @param {object} record { accountId, date: YYYY-MM-DD, ... }
 */
export async function saveDailyHistory(platform, record) {
  const collection = historyCollection(platform);
  assertAccountId(record?.accountId, "saveDailyHistory");
  if (!isDateKey(record.date)) throw new Error("saveDailyHistory: record.date must be YYYY-MM-DD");
  const id = historyDocId(record.accountId, record.date);
  const doc = toFirestoreSafe({ ...record, id, platform });

  const db = await getFirestore();
  if (db) {
    await db.collection(collection).doc(id).set(doc, { merge: true });
    return doc;
  }
  const key = `${platform}:${id}`;
  memoryHistory[key] = { ...(memoryHistory[key] || {}), ...doc };
  return memoryHistory[key];
}

/**
 * History records for the last `days` days, oldest first.
 * Range-scans the document id (ascending only — see getRecentSnapshots) and
 * filters on accountId, since one account id can prefix another's.
 */
export async function getDailyHistory(platform, accountId, days = 90) {
  const collection = historyCollection(platform);
  assertAccountId(accountId, "getDailyHistory");
  const span = Math.min(Math.max(Number(days) || 90, 1), HISTORY_MAX_DAYS);
  const since = new Date(Date.now() - span * 86400000).toISOString().slice(0, 10);
  const prefix = historyDocId(accountId, "");

  const db = await getFirestore();
  let records = [];
  if (db) {
    const { FieldPath } = await import("firebase-admin/firestore");
    const snap = await db
      .collection(collection)
      .orderBy(FieldPath.documentId())
      .startAt(`${prefix}${since}`)
      .endAt(`${prefix}\uf8ff`)
      .get();
    snap.forEach((doc) => records.push(doc.data()));
  } else {
    records = Object.entries(memoryHistory)
      .filter(([key]) => key.startsWith(`${platform}:${prefix}`))
      .map(([, rec]) => rec);
  }

  return records
    .filter((r) => r.accountId === accountId && isDateKey(r.date) && r.date >= since)
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ─── Instagram Stories ─────────────────────────────────────────

let memoryStories = {};

/** Save (merge) the latest numbers for one story. */
export async function saveStorySnapshot(record) {
  assertAccountId(record?.accountId, "saveStorySnapshot");
  const id = storyDocId(record.accountId, record.timestamp, record.storyId);
  if (!id) throw new Error("saveStorySnapshot: story needs a timestamp and id");
  const doc = toFirestoreSafe({ ...record, id });
  const db = await getFirestore();
  if (db) {
    await db.collection(STORIES_COLLECTION).doc(id).set(doc, { merge: true });
    return doc;
  }
  memoryStories[id] = { ...(memoryStories[id] || {}), ...doc };
  return memoryStories[id];
}

/**
 * Stories published from `startDate` (YYYY-MM-DD, UTC) on, newest first.
 * Ids start `story_<accountId>_<timestamp>`, so the id range is the date range.
 */
export async function getStorySnapshots(accountId, startDate) {
  assertAccountId(accountId, "getStorySnapshots");
  const prefix = `story_${accountId}_`;
  const from = `${prefix}${String(startDate || "").replace(/-/g, "")}`;
  let records = [];
  const db = await getFirestore();
  if (db) {
    const { FieldPath } = await import("firebase-admin/firestore");
    const snap = await db
      .collection(STORIES_COLLECTION)
      .orderBy(FieldPath.documentId())
      .startAt(from)
      .endAt(`${prefix}\uf8ff`)
      .get();
    snap.forEach((doc) => records.push(doc.data()));
  } else {
    records = Object.entries(memoryStories)
      .filter(([id]) => id >= from && id.startsWith(prefix))
      .map(([, rec]) => rec);
  }
  return records
    .filter((r) => r.accountId === accountId)
    .sort((a, b) => String(b.timestamp || "").localeCompare(String(a.timestamp || "")));
}

// ─── Snapshot CRUD ─────────────────────────────────────────────

/**
 * Save a point-in-time analytics snapshot.
 * @param {object} data — The snapshot data
 * @returns {Promise<object>} — The saved snapshot
 */
export async function saveAnalyticsSnapshot(data, accountId) {
  assertAccountId(accountId, "saveAnalyticsSnapshot");
  const dateKey = new Date().toISOString().slice(0, 10);
  const snapshot = {
    id: `snap_${accountId}_${dateKey}`,
    accountId,
    timestamp: new Date().toISOString(),
    ...data,
  };

  const db = await getFirestore();
  if (db) {
    try {
      await db
        .collection(SNAPSHOTS_COLLECTION)
        .doc(snapshot.id)
        .set(toFirestoreSafe(snapshot), { merge: true });
      console.log(`[Analytics Store] [${accountId}] Snapshot saved: ${snapshot.id}`);
      return snapshot;
    } catch (err) {
      console.error(`[Analytics Store] [${accountId}] Firestore save failed:`, err.message);
    }
  }

  // Memory fallback — replace if same id, else append
  const existingIdx = memorySnapshots.findIndex((s) => s.id === snapshot.id);
  if (existingIdx >= 0) {
    memorySnapshots[existingIdx] = snapshot;
  } else {
    memorySnapshots.push(snapshot);
  }

  return snapshot;
}

/**
 * Retrieve the most recent N snapshots.
 * @param {number} count — Number of snapshots (default 8)
 * @param {string} accountId — Account identifier
 * @returns {Promise<object[]>}
 */
export async function getRecentSnapshots(count = 8, accountId) {
  assertAccountId(accountId, "getRecentSnapshots");
  const db = await getFirestore();
  if (db) {
    try {
      // Snapshot ids are `snap_<accountId>_<YYYY-MM-DD>`, so both the account
      // filter and the date ordering can ride on the document id.
      //
      // The original query — .where("accountId") + .orderBy("timestamp") —
      // needed a composite index that was never created, so every read threw
      // FAILED_PRECONDITION, computeTrends() always saw zero snapshots, and the
      // calendar prompt permanently reported "No historical trends available".
      //
      // Ordering is ASCENDING deliberately: Firestore auto-creates the __name__
      // index ascending only, so orderBy(documentId, "desc") demands an index of
      // its own. The range is bounded by date and reversed in memory instead.
      const { FieldPath } = await import("firebase-admin/firestore");
      const prefix = `snap_${accountId}_`;
      const since = new Date(Date.now() - SNAPSHOT_LOOKBACK_DAYS * 86400000)
        .toISOString()
        .slice(0, 10);

      const snap = await db
        .collection(SNAPSHOTS_COLLECTION)
        .orderBy(FieldPath.documentId())
        .startAt(`${prefix}${since}`)
        .endAt(`${prefix}\uf8ff`)
        .get();

      const results = [];
      snap.forEach((doc) => results.push(doc.data()));

      return results
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, count);
    } catch (err) {
      console.error(`[Analytics Store] [${accountId}] Firestore read failed:`, err.message);
    }
  }

  return memorySnapshots
    .filter((s) => (s.accountId || "skillizee") === accountId)
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, count);
}

// ─── Post Performance Logging ──────────────────────────────────

/**
 * Log performance metrics for a specific post (for trend detection).
 * @param {string} mediaId
 * @param {object} metrics — { reach, impressions, saves, shares, ... }
 */
export async function logPostPerformance(mediaId, metrics, accountId) {
  assertAccountId(accountId, "logPostPerformance");
  const logEntry = {
    mediaId,
    accountId,
    timestamp: new Date().toISOString(),
    ...metrics,
  };

  const db = await getFirestore();
  if (db) {
    try {
      const docId = `${accountId}_${mediaId}_${new Date().toISOString().slice(0, 10)}`;
      await db.collection(POST_PERFORMANCE_COLLECTION).doc(docId).set(logEntry);
      return logEntry;
    } catch (err) {
      console.error("[Analytics Store] Post log save failed:", err.message);
    }
  }

  // Memory fallback
  const memKey = `${accountId}_${mediaId}`;
  if (!memoryPostLogs[memKey]) memoryPostLogs[memKey] = [];
  memoryPostLogs[memKey].push(logEntry);
  return logEntry;
}

/**
 * Get performance history for a specific post.
 * @param {string} mediaId
 * @param {string} accountId
 * @returns {Promise<object[]>}
 */
export async function getPostPerformanceHistory(mediaId, accountId) {
  assertAccountId(accountId, "getPostPerformanceHistory");
  const db = await getFirestore();
  if (db) {
    try {
      // Same document-id range as getRecentSnapshots: ids are
      // `<accountId>_<mediaId>_<YYYY-MM-DD>`, so both filters and the ordering
      // ride on the ascending __name__ index and need no composite index.
      const { FieldPath } = await import("firebase-admin/firestore");
      const prefix = `${accountId}_${mediaId}_`;
      const since = new Date(Date.now() - SNAPSHOT_LOOKBACK_DAYS * 86400000)
        .toISOString()
        .slice(0, 10);

      const snap = await db
        .collection(POST_PERFORMANCE_COLLECTION)
        .orderBy(FieldPath.documentId())
        .startAt(`${prefix}${since}`)
        .endAt(`${prefix}\uf8ff`)
        .get();

      const results = [];
      snap.forEach((doc) => results.push(doc.data()));

      return results
        .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
        .slice(0, 30);
    } catch (err) {
      console.error("[Analytics Store] Post history read failed:", err.message);
    }
  }

  const memKey = `${accountId}_${mediaId}`;
  return (memoryPostLogs[memKey] || []).slice(-30).reverse();
}

// ─── Trend Computation ────────────────────────────────────────

/**
 * Compute week-over-week trends from snapshots.
 * @param {object[]} snapshots — Ordered newest-first
 * @returns {{ trends: object, direction: object }}
 */
export function computeTrends(snapshots) {
  if (!snapshots || snapshots.length < 2) {
    return {
      available: false,
      trends: {},
      direction: {},
      summary: "Not enough data for trend analysis. Need at least 2 weekly snapshots.",
    };
  }

  const current = snapshots[0];
  const previous = snapshots[1];

  const trendKeys = [
    { key: "newFollowers", path: "account.newFollowers" },
    { key: "reach", path: "account.reach_28d" },
    { key: "views", path: "account.views_28d" },
    { key: "profileViews", path: "account.profileViews_7d" },
    { key: "websiteClicks", path: "account.websiteClicks_7d" },
    { key: "reelAvgReach", path: "contentBreakdown.reels.avgReach" },
    { key: "carouselAvgReach", path: "contentBreakdown.carousels.avgReach" },
    { key: "staticAvgReach", path: "contentBreakdown.static.avgReach" },
    { key: "reelAvgEngagement", path: "contentBreakdown.reels.avgEngagement" },
    { key: "carouselAvgEngagement", path: "contentBreakdown.carousels.avgEngagement" },
  ];

  const trends = {};
  const direction = {};

  for (const { key, path } of trendKeys) {
    const rawCur = getNestedValue(current, path);
    const rawPrev = getNestedValue(previous, path);
    // A metric missing from either snapshot (e.g. stored before it was
    // recorded) has no trend — reporting a change from 0 would be invented.
    if (rawCur == null || rawPrev == null) {
      trends[key] = { available: false };
      direction[key] = "unknown";
      continue;
    }
    const curVal = Number(rawCur) || 0;
    const prevVal = Number(rawPrev) || 0;

    const change = curVal - prevVal;
    const percentChange = prevVal > 0 ? ((change / prevVal) * 100).toFixed(1) : "N/A";

    trends[key] = {
      current: curVal,
      previous: prevVal,
      change,
      percentChange,
    };

    direction[key] = change > 0 ? "up" : change < 0 ? "down" : "flat";
  }

  // Generate human-readable summary
  const summaryParts = [];
  if (trends.newFollowers?.available !== false && direction.newFollowers !== "flat") {
    summaryParts.push(`Net new followers ${trends.newFollowers.current} (previous snapshot ${trends.newFollowers.previous})`);
  }
  if (direction.reelAvgReach === "up") summaryParts.push(`Reel reach up ${trends.reelAvgReach.percentChange}%`);
  if (direction.reelAvgReach === "down") summaryParts.push(`Reel reach down ${trends.reelAvgReach.percentChange}%`);

  return {
    available: true,
    trends,
    direction,
    summary: summaryParts.join(". ") || "Metrics stable — no significant changes.",
    currentSnapshot: current.id,
    previousSnapshot: previous.id,
  };
}

/**
 * Build a complete analytics snapshot from deep insights data.
 * @param {object} accountInsights — from fetchAccountInsights
 * @param {object[]} postsWithInsights — from fetchAllPostsWithDeepInsights
 * @param {object} demographics — from fetchAudienceDemographics
 * @returns {object} — formatted snapshot
 */
export function buildSnapshotFromInsights(accountInsights, postsWithInsights, demographics) {
  const reels = postsWithInsights.filter((p) => p.format === "Reel");
  const carousels = postsWithInsights.filter((p) => p.format === "Carousel");
  const staticPosts = postsWithInsights.filter((p) => p.format === "Static");

  const avgMetric = (posts, key) => {
    if (posts.length === 0) return 0;
    const total = posts.reduce((s, p) => s + (p.insights?.[key] || 0), 0);
    return Math.round(total / posts.length);
  };

  // Hashtag analysis
  const hashtagPerformance = {};
  for (const post of postsWithInsights) {
    for (const tag of post.hashtags) {
      if (!hashtagPerformance[tag]) {
        hashtagPerformance[tag] = { count: 0, totalReach: 0, totalEngagement: 0 };
      }
      hashtagPerformance[tag].count += 1;
      hashtagPerformance[tag].totalReach += post.insights?.reach || 0;
      hashtagPerformance[tag].totalEngagement += post.insights?.totalInteractions || 0;
    }
  }

  // Compute averages for each hashtag
  for (const tag of Object.keys(hashtagPerformance)) {
    const h = hashtagPerformance[tag];
    h.avgReach = h.count > 0 ? Math.round(h.totalReach / h.count) : 0;
    h.avgEngagement = h.count > 0 ? Math.round(h.totalEngagement / h.count) : 0;
  }

  // Posting patterns — day-of-week distribution
  const dayOfWeekCounts = { Mon: 0, Tue: 0, Wed: 0, Thu: 0, Fri: 0, Sat: 0, Sun: 0 };
  const hourCounts = Array.from({ length: 24 }, () => 0);
  const dayNames = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

  for (const post of postsWithInsights) {
    if (post.timestamp) {
      const d = new Date(post.timestamp);
      dayOfWeekCounts[dayNames[d.getDay()]] += 1;
      hourCounts[d.getHours()] += 1;
    }
  }

  // Top 5 posts by engagement
  const topPosts = [...postsWithInsights]
    .sort((a, b) => (b.insights?.totalInteractions || 0) - (a.insights?.totalInteractions || 0))
    .slice(0, 5)
    .map((p) => ({
      id: p.id,
      format: p.format,
      caption: p.caption.substring(0, 100),
      engagement: p.insights?.totalInteractions || 0,
      reach: p.insights?.reach || 0,
      saved: p.insights?.saved || 0,
      timestamp: p.timestamp,
    }));

  return {
    account: {
      // follower_count is net NEW followers per day (v22), not the total —
      // sum the series. The follower total is not part of account insights.
      newFollowers: Array.isArray(accountInsights?.follower_count?.timeSeries)
        ? accountInsights.follower_count.timeSeries.reduce((s, p) => s + (Number(p.value) || 0), 0)
        : null,
      reach_28d: accountInsights?.reach?.value || 0,
      // v22 replaced impressions with views; impressions was never fetched.
      views_28d: accountInsights?.views?.value ?? null,
      profileViews_7d: accountInsights?.profile_views?.value || 0,
      websiteClicks_7d: accountInsights?.website_clicks?.value || 0,
      emailContacts_7d: accountInsights?.email_contacts?.value || 0,
    },
    contentBreakdown: {
      reels: {
        count: reels.length,
        avgReach: avgMetric(reels, "reach"),
        avgEngagement: avgMetric(reels, "totalInteractions"),
        avgWatchTime: avgMetric(reels, "avgWatchTime"),
        avgSaves: avgMetric(reels, "saved"),
        avgShares: avgMetric(reels, "shares"),
      },
      carousels: {
        count: carousels.length,
        avgReach: avgMetric(carousels, "reach"),
        avgEngagement: avgMetric(carousels, "totalInteractions"),
        avgSaves: avgMetric(carousels, "saved"),
        avgShares: avgMetric(carousels, "shares"),
      },
      static: {
        count: staticPosts.length,
        avgReach: avgMetric(staticPosts, "reach"),
        avgEngagement: avgMetric(staticPosts, "totalInteractions"),
        avgSaves: avgMetric(staticPosts, "saved"),
      },
    },
    topPosts,
    hashtags: hashtagPerformance,
    postingPatterns: {
      dayOfWeek: dayOfWeekCounts,
      hourOfDay: hourCounts,
    },
    audienceDemographics: demographics?.available
      ? {
          // Arrays of objects, NOT Object.entries() pairs. Firestore has no
          // nested-array type, so an array of [name, count] tuples is rejected
          // outright: "Property audienceDemographics contains an invalid
          // nested entity" — which failed the whole snapshot write.
          topCities: rankBreakdown(demographics.city, 10),
          topCountries: rankBreakdown(demographics.country, 10),
          genderAge: demographics.genderAge || {},
        }
      : null,
    totalPostsAnalyzed: postsWithInsights.length,
  };
}

// ─── Helpers ───────────────────────────────────────────────────

function getNestedValue(obj, path) {
  return path.split(".").reduce((current, key) => current?.[key], obj);
}
