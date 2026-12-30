/** Targets set for one week or month, one Firestore document each (`report_targets/weekly_2026-12-28`). */
import { getFirestore } from "./meta/analytics-store";
import { periodId } from "./report-targets";

const COLLECTION = "report_targets";
// Development without Firestore. On globalThis so every route sees one copy.
const memory = globalThis.__skzReportTargets || (globalThis.__skzReportTargets = new Map());

/** @returns {Promise<Record<string, string>[]>} target text by row id, for each period id */
export async function getSetTargets(ids) {
  const db = await getFirestore();
  if (!db) return ids.map((id) => memory.get(id) || {});
  return (await Promise.all(ids.map((id) => db.collection(COLLECTION).doc(id).get()))).map((d) => d.data()?.targets || {});
}

/** What is set for a report's week and month: { weekly, monthly }. */
export async function getTargetsFor({ week, month }) {
  const [weekly, monthly] = await getSetTargets([periodId("weekly", week.startDate), periodId("monthly", month.startDate)]);
  return { weekly, monthly };
}

/** Changes only the rows given, so two people can save at once; an empty text removes the row's target. */
export async function saveSetTargets({ id, targets }, setBy, now = new Date()) {
  const merge = (saved) => Object.fromEntries(Object.entries({ ...saved, ...targets }).filter(([, text]) => text));
  const db = await getFirestore();
  if (!db) return void memory.set(id, merge(memory.get(id)));
  const ref = db.collection(COLLECTION).doc(id);
  await db.runTransaction(async (tx) => {
    const saved = (await tx.get(ref)).data()?.targets;
    tx.set(ref, { targets: merge(saved), setBy, setAt: now.toISOString() });
  });
}
