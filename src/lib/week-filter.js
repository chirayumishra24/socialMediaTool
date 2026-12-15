const MS_PER_DAY = 86400 * 1000;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function isIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE_RE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function toIsoDate(dateInput = new Date()) {
  if (typeof dateInput === "string") {
    if (isIsoDate(dateInput)) return dateInput;
    const parsed = new Date(dateInput);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  }
  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return dateInput.toISOString().slice(0, 10);
  }
  return null;
}

export function parseUtcDate(isoDate) {
  if (!isIsoDate(isoDate)) return null;
  return new Date(`${isoDate}T00:00:00.000Z`);
}

/** "3 Sep 2026": can't be misread as month/day. */
export function formatDay(iso) {
  if (!isIsoDate(iso)) return "";
  return new Date(`${iso}T00:00:00.000Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatWeekLabel(startDate, endDate) {
  const s = parseUtcDate(startDate);
  const e = parseUtcDate(endDate);
  if (!s || !e) return "";
  const sMon = MONTH_SHORT[s.getUTCMonth()];
  const sDay = s.getUTCDate();
  const sYear = s.getUTCFullYear();
  const eMon = MONTH_SHORT[e.getUTCMonth()];
  const eDay = e.getUTCDate();
  const eYear = e.getUTCFullYear();

  if (sYear !== eYear) {
    return `${sMon} ${sDay}, ${sYear} – ${eMon} ${eDay}, ${eYear}`;
  }
  if (sMon === eMon) {
    return `${sMon} ${sDay} – ${eDay}, ${eYear}`;
  }
  return `${sMon} ${sDay} – ${eMon} ${eDay}, ${eYear}`;
}

export function getWeekBoundsForDate(dateInput = new Date()) {
  const iso = toIsoDate(dateInput);
  const d = parseUtcDate(iso);
  if (!d) return null;

  const day = d.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(d.getTime() + diffToMonday * MS_PER_DAY);
  const sunday = new Date(monday.getTime() + 6 * MS_PER_DAY);

  const startDate = monday.toISOString().slice(0, 10);
  const endDate = sunday.toISOString().slice(0, 10);
  return {
    startDate,
    endDate,
    label: formatWeekLabel(startDate, endDate),
  };
}

export function shiftWeekBounds(startDate, deltaWeeks = 0) {
  const bounds = getWeekBoundsForDate(startDate);
  if (!bounds) return null;
  const start = parseUtcDate(bounds.startDate);
  const shifted = new Date(start.getTime() + Number(deltaWeeks || 0) * 7 * MS_PER_DAY);
  return getWeekBoundsForDate(shifted);
}

export function getPresetWeek(preset = "this", now = new Date()) {
  const thisWeek = getWeekBoundsForDate(now);
  if (!thisWeek) return null;
  if (preset === "last") {
    return shiftWeekBounds(thisWeek.startDate, -1);
  }
  return thisWeek;
}

export function isValidDateRange(startDate, endDate) {
  if (!isIsoDate(startDate) || !isIsoDate(endDate)) return false;
  return startDate <= endDate;
}

export function filterItemsByWeek(items = [], startDate, endDate, dateSelector) {
  if (!Array.isArray(items)) return [];
  if (!isValidDateRange(startDate, endDate)) return items;

  const getValue =
    typeof dateSelector === "function"
      ? dateSelector
      : (item) => item?.timestamp ?? item?.publishedAt ?? item?.date ?? null;

  return items.filter((item) => {
    const raw = getValue(item);
    const iso = toIsoDate(raw);
    if (!iso) return false;
    return iso >= startDate && iso <= endDate;
  });
}

export function countDaysInclusive(startDate, endDate) {
  if (!isValidDateRange(startDate, endDate)) return 0;
  const s = parseUtcDate(startDate);
  const e = parseUtcDate(endDate);
  return Math.round((e.getTime() - s.getTime()) / MS_PER_DAY) + 1;
}
