/** The school an admin picked for a podcast video, one Firestore document per video (`podcast_schools`). */
import { getFirestore } from "./meta/analytics-store";

const COLLECTION = "podcast_schools";
// Development without Firestore. On globalThis so every route sees one copy.
const memory = globalThis.__skzPodcastSchools || (globalThis.__skzPodcastSchools = new Map());

/** @returns {Promise<Record<string, string>>} school by video id */
export async function getPodcastSchools() {
  const db = await getFirestore();
  if (!db) return Object.fromEntries(memory);
  return Object.fromEntries((await db.collection(COLLECTION).get()).docs.map((d) => [d.id, d.data().school]));
}

export async function setPodcastSchool({ videoId, school }, setBy, now = new Date()) {
  const db = await getFirestore();
  if (db) await db.collection(COLLECTION).doc(videoId).set({ school, setBy, setAt: now.toISOString() });
  else memory.set(videoId, school);
}
