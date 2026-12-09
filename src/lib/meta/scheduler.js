/**
 * Skilizee — Meta Content Scheduler
 *
 * Manages the scheduled posts queue using Firestore (with in-memory/localStorage fallback).
 * Provides functions to schedule, retrieve, cancel, and publish queued posts.
 */

import { assertAccountId } from "../accounts";
import { publishToMultiplePlatforms } from "./publisher";
import {
  validatePublishPayload,
  publishOutcome,
  describeErrors,
  claimBlocker,
  isStalePublishing,
  INTERRUPTED_MESSAGE,
} from "./publish-rules";

const SCHEDULED_COLLECTION = "scheduled_posts";

const PUBLISHING_NOW = "This post is being published right now and cannot be cancelled. Refresh in a minute to see the result.";

// A sweep stops starting new posts after this long, leaving headroom inside the
// cron route's 300s maxDuration for the one in flight. The rest wait for the next sweep.
const SWEEP_BUDGET_MS = 150_000;

// In-memory fallback
let memoryScheduledPosts = [];

// Helper to get Firestore DB reference
let firestoreDb = null;
async function getFirestore() {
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

/**
 * Schedule a new post.
 * @param {{ caption: string, platforms: string[], mediaUrl?: string, scheduledAt: string }} post
 */
export async function schedulePost({ caption, platforms, mediaUrl, mediaUrls, mediaType, scheduledAt, accountId }) {
  assertAccountId(accountId, "schedulePost");
  if (!caption) throw new Error("Caption is required");
  if (!platforms || platforms.length === 0) throw new Error("At least one platform is required");
  if (!scheduledAt) throw new Error("Scheduled time (scheduledAt) is required");

  const newPost = {
    id: `sched_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
    caption,
    platforms,
    mediaUrl: mediaUrl || (Array.isArray(mediaUrls) ? mediaUrls[0] || "" : ""),
    mediaUrls: Array.isArray(mediaUrls) ? mediaUrls : [],
    mediaType: mediaType || null,
    scheduledAt: new Date(scheduledAt).toISOString(),
    // scheduled → publishing → published | partial | failed. Only "scheduled" is ever claimed.
    status: "scheduled",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    claimedAt: null,
    error: null,
    errors: [],
    results: null,
    accountId,
  };

  const db = await getFirestore();
  if (db) {
    try {
      await db.collection(SCHEDULED_COLLECTION).doc(newPost.id).set(newPost);
      console.log(`[Scheduler] Post scheduled in Firestore for ${newPost.scheduledAt}`);
      return newPost;
    } catch (err) {
      console.error("[Scheduler] Firestore write failed:", err.message);
    }
  }

  // Fallback to memory
  memoryScheduledPosts.push(newPost);
  console.log(`[Scheduler] Post scheduled in memory for ${newPost.scheduledAt}`);
  return newPost;
}

/**
 * Retrieve scheduled posts for one account.
 * Posts written before multi-account support have no `accountId` and are
 * treated as belonging to the default account.
 * Pass accountId = null to retrieve every account's queue (cron sweeps only).
 */
export async function getScheduledPosts(accountId) {
  if (accountId !== null) assertAccountId(accountId, "getScheduledPosts"); // null = every account (cron)
  const belongsToAccount = (p) =>
    accountId === null || (p.accountId || "skillizee") === accountId;

  const db = await getFirestore();
  if (db) {
    try {
      const snapshot = await db.collection(SCHEDULED_COLLECTION).orderBy("scheduledAt", "asc").get();
      const posts = [];
      snapshot.forEach((doc) => {
        const data = doc.data();
        if (belongsToAccount(data)) posts.push(data);
      });
      return posts;
    } catch (err) {
      console.error("[Scheduler] Firestore read failed:", err.message);
    }
  }

  return memoryScheduledPosts
    .filter(belongsToAccount)
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
}

/**
 * Delete a scheduled post by ID (cancel schedule).
 * When accountId is given, the post must belong to that account — this stops
 * one account from cancelling another account's queued posts.
 */
export async function deleteScheduledPost(id, accountId = null) {
  const db = await getFirestore();
  if (db) {
    try {
      const ref = db.collection(SCHEDULED_COLLECTION).doc(id);
      if (accountId) {
        const doc = await ref.get();
        if (!doc.exists) throw new Error(`Scheduled post with ID ${id} not found.`);
        if ((doc.data().accountId || "skillizee") !== accountId) {
          throw new Error(`Scheduled post ${id} does not belong to account ${accountId}.`);
        }
        if (doc.data().status === "publishing") throw new Error(PUBLISHING_NOW);
      }
      await ref.delete();
      return { success: true };
    } catch (err) {
      // Ownership/not-found errors are real answers — surface them, don't fall through.
      if (!/Firestore|network|deadline/i.test(err.message)) throw err;
      console.error("[Scheduler] Firestore delete failed:", err.message);
    }
  }

  const target = memoryScheduledPosts.find((p) => p.id === id);
  if (!target) throw new Error(`Scheduled post with ID ${id} not found.`);
  if (accountId && (target.accountId || "skillizee") !== accountId) {
    throw new Error(`Scheduled post ${id} does not belong to account ${accountId}.`);
  }
  if (target.status === "publishing") throw new Error(PUBLISHING_NOW);
  memoryScheduledPosts = memoryScheduledPosts.filter((p) => p.id !== id);

  return { success: true };
}

// ─── Execution ─────────────────────────────────────────────────

/**
 * Atomically move a row from one status to another.
 *
 * Firestore: a transaction, so two overlapping sweeps (cron fires every few
 * minutes; a sweep can run for several) cannot both claim the same post —
 * the loser's transaction re-reads, sees the new status and backs off.
 * Memory: a synchronous check-and-set, which is atomic in one Node process.
 *
 * @param {(post: object) => string|null} guard — returns a reason to refuse, or null
 * @returns {Promise<{ post: object|null, reason: string|null }>}
 */
async function transitionPost(id, guard, patch) {
  const db = await getFirestore();
  if (db) {
    // No memory fallback here: the row lives in Firestore, and claiming a
    // stale in-memory copy is exactly how a post would be published twice.
    const ref = db.collection(SCHEDULED_COLLECTION).doc(id);
    return db.runTransaction(async (tx) => {
      const doc = await tx.get(ref);
      const current = doc.exists ? doc.data() : null;
      const reason = guard(current);
      if (reason) return { post: null, reason };
      // Firestore rejects undefined anywhere in the document; strip it.
      const next = JSON.parse(JSON.stringify({ ...current, ...patch, updatedAt: new Date().toISOString() }));
      tx.set(ref, next);
      return { post: next, reason: null };
    });
  }

  const idx = memoryScheduledPosts.findIndex((p) => p.id === id);
  const current = idx === -1 ? null : memoryScheduledPosts[idx];
  const reason = guard(current);
  if (reason) return { post: null, reason };
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  memoryScheduledPosts[idx] = next;
  return { post: next, reason: null };
}

/** Record the final state of a claimed post. Only a "publishing" row is updated. */
async function finishPost(id, patch) {
  const { post, reason } = await transitionPost(
    id,
    (p) => (p?.status === "publishing" ? null : `status is ${p?.status || "missing"}`),
    patch
  );
  if (!post) console.error(`[Scheduler] Could not record result for ${id}: ${reason}`);
  return post;
}

/**
 * Claim one due post and publish it.
 *
 * @returns {Promise<{ id: string, status: string, skipped?: string, post?: object }>}
 *   status "skipped" when another run already has it or it is not due.
 */
export async function executeScheduledPost(id, now = new Date()) {
  const { post: claimed, reason } = await transitionPost(
    id,
    (p) => claimBlocker(p, now),
    { status: "publishing", claimedAt: new Date().toISOString() }
  );
  if (!claimed) return { id, status: "skipped", skipped: reason };

  // Rows queued before validation existed can hold blob: handles or other
  // payloads Meta will never accept — fail them with the reason, without calling Meta.
  const invalid = validatePublishPayload(claimed);
  if (invalid) {
    const post = await finishPost(id, { status: "failed", error: invalid, errors: [], results: null });
    return { id, status: "failed", post };
  }

  let response;
  try {
    response = await publishToMultiplePlatforms({
      caption: claimed.caption,
      platforms: claimed.platforms,
      mediaUrl: claimed.mediaUrl,
      mediaUrls: claimed.mediaUrls,
      mediaType: claimed.mediaType,
      accountId: claimed.accountId || "skillizee", // rows from before multi-account support
    });
  } catch (err) {
    response = { results: [], errors: [{ platform: "all", error: err.message }] };
  }

  const status = publishOutcome(response.results, response.errors);
  const post = await finishPost(id, {
    status,
    results: response.results.length ? response.results : null,
    errors: response.errors,
    error: response.errors.length ? describeErrors(response.errors) : null,
    publishedAt: response.results.length ? new Date().toISOString() : null,
  });

  return { id, status, post };
}

/**
 * Mark posts stuck in "publishing" (their run died mid-publish) as failed,
 * with a message saying they may already be live. They are never retried
 * automatically: publishing twice is worse than not publishing.
 */
async function recoverInterrupted(posts, now) {
  const recovered = [];
  for (const p of posts.filter((x) => isStalePublishing(x, now))) {
    const { post } = await transitionPost(
      p.id,
      (cur) => (isStalePublishing(cur, now) ? null : "no longer stale"),
      { status: "failed", error: INTERRUPTED_MESSAGE, interrupted: true }
    );
    if (post) {
      console.warn(`[Scheduler] Post ${p.id} was left mid-publish; marked failed (not retried).`);
      recovered.push(p.id);
    }
  }
  return recovered;
}

/** Rough worst case for one post, used to decide whether to start it this sweep. */
function estimatePostMs(post) {
  const urls = [post.mediaUrl, ...(post.mediaUrls || [])].filter(Boolean);
  const hasVideo = post.mediaType === "video" || urls.some((u) => /\.(mp4|mov|m4v)(\?|$)/i.test(u));
  return hasVideo ? 260_000 : 60_000;
}

/**
 * Publish every due post, within a time budget.
 *
 * Posts that would not finish inside the budget are left "scheduled" for the
 * next sweep rather than started and cut off by the function timeout.
 *
 * @returns {Promise<{ executed: object[], deferred: string[], recovered: string[], due: number }>}
 */
export async function checkAndPublishPending({ budgetMs = SWEEP_BUDGET_MS } = {}) {
  const startedAt = Date.now();
  const now = new Date();

  // null = every account: the cron sweep publishes the whole queue.
  const allPosts = await getScheduledPosts(null);
  const recovered = await recoverInterrupted(allPosts, now);
  const due = allPosts.filter((post) => !claimBlocker(post, now));

  console.log(`[Scheduler] ${allPosts.length} queued, ${due.length} due, ${recovered.length} interrupted runs recovered.`);

  const executed = [];
  const deferred = [];
  for (const post of due) {
    const elapsed = Date.now() - startedAt;
    // The first post always runs, so one long video cannot stall the queue forever.
    if (executed.length > 0 && elapsed + estimatePostMs(post) > budgetMs) {
      deferred.push(post.id);
      continue;
    }
    try {
      console.log(`[Scheduler] Publishing post ${post.id}...`);
      executed.push(await executeScheduledPost(post.id, now));
    } catch (err) {
      // A claim or bookkeeping failure — the post itself stays as it was.
      console.error(`[Scheduler] Failed executing post ${post.id}:`, err.message);
      executed.push({ id: post.id, status: "error", error: err.message });
    }
  }

  return { executed, deferred, recovered, due: due.length };
}
