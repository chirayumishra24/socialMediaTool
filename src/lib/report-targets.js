/**
 * Pure rules for targets set on /admin/targets. A set target replaces the usual
 * one (the sheet's, or CCIS's for a branch that follows it) for one week or one
 * month only. Server only: it reads targets-sheet.js, which holds the sheet's id.
 */
import { reportRows } from "./target-report.js";
import { TARGET_PATTERN, metricLabel } from "./target-report-view.js";
import { parseTargetValue } from "./targets-sheet.js";
import { formatWeekLabel, getPresetWeek, shiftWeekBounds, toIsoDate } from "./week-filter.js";

const PLATFORM_LABELS = { instagram: "Instagram", youtube: "YouTube", podcast: "Podcasts" };

export const periodId = (period, startDate) => `${period}_${startDate}`;

/**
 * The weeks and months targets can be set for: the last, this and the next one.
 * `shownFrom` is the day the report starts to show it, null when it already does:
 * a week from its Monday, a month once it is over.
 */
export function editablePeriods(now = new Date()) {
  const today = toIsoDate(now);
  const monthDay = (shift, day) => toIsoDate(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + shift, day)));
  const make = (period, name, startDate, endDate, shownFrom) => ({
    id: periodId(period, startDate), period, name, label: formatWeekLabel(startDate, endDate), shownFrom: shownFrom > today ? shownFrom : null,
  });
  const shifts = [["Last", -1], ["This", 0], ["Next", 1]];
  return [
    ...shifts.map(([name, shift]) => {
      const { startDate, endDate } = shiftWeekBounds(getPresetWeek("this", now).startDate, shift);
      return make("weekly", `${name} week`, startDate, endDate, startDate);
    }),
    ...shifts.map(([name, shift]) => make("monthly", `${name} month`, monthDay(shift, 1), monthDay(shift + 1, 0), monthDay(shift + 1, 1))),
  ];
}

/** What each row's target is, or would be, without one set for it. By row id. */
export function usualTargets(sources, period, set) {
  return Object.fromEntries(
    reportRows(...sources).map(({ id }) => {
      const others = { ...set, [id]: undefined };
      return [id, reportRows(...sources, { [period]: others }).find((r) => r.id === id)[period].display];
    })
  );
}

function isTarget(text) {
  if (text.length > 30 || !new RegExp(`^${TARGET_PATTERN}$`).test(text)) return false;
  const { min, max } = parseTargetValue(text);
  return min > 0 && max >= min;
}

/**
 * Check a request to set targets. Only the rows that change are sent; an empty
 * text goes back to the usual target.
 * @returns {{ error: string } | { value: { id: string, targets: Record<string, string> } }}
 */
export function validateSetTargets(body, { rows, periods }) {
  if (!periods.some((p) => p.id === body?.id)) return { error: "Targets can be set for the last, this and the next week or month. Reload the page and try again." };
  const sent = body.targets && typeof body.targets === "object" && !Array.isArray(body.targets) ? Object.entries(body.targets) : [];
  if (!sent.length) return { error: "No target was changed" };
  const targets = {};
  for (const [rowId, raw] of sent) {
    const row = rows.find((r) => r.id === rowId);
    if (!row || typeof raw !== "string") return { error: "Unknown metric. Reload the page and try again." };
    const text = raw.trim();
    if (text && !isTarget(text)) {
      return { error: `${row.brandLabel} ${PLATFORM_LABELS[row.platform]}, ${metricLabel(row)}: write a number above 0, like 800, 5k or 8000-10000.` };
    }
    targets[rowId] = text;
  }
  return { value: { id: body.id, targets } };
}
