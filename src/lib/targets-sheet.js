/**
 * Google Sheet Target Dashboard Alignment & Progress Evaluator.
 *
 * Reads the SME's Target Dashboard tab from Google Sheets (CSV export of one tab)
 * and normalizes weekly, monthly, 3-month, and year-end targets per Brand & Platform
 * (CCIS, SkilliZee, and upcoming brands like Lata Ma'am).
 */

export const DEFAULT_TARGET_SHEET_ID = "16GwaJyfdHChIDUo45hpQIL3Q4eY4mJCutSdr-_6pXsY";
export const DEFAULT_TARGET_SHEET_GID = "112167283"; // the "Target Dashboard" tab

/**
 * The `export` endpoint, not `gviz/tq`: gviz gives each column one type and
 * silently blanks cells that don't fit, so "5k" in a mostly numeric column
 * came back empty.
 */
export function getTargetSheetCsvUrl(
  sheetId = process.env.SME_TARGET_SHEET_ID || DEFAULT_TARGET_SHEET_ID,
  gid = process.env.SME_TARGET_SHEET_GID || DEFAULT_TARGET_SHEET_GID
) {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gid)}`;
}

export function getTargetSheetEditUrl(
  sheetId = process.env.SME_TARGET_SHEET_ID || DEFAULT_TARGET_SHEET_ID
) {
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/edit?usp=sharing`;
}

/** Parse RFC-4180 CSV text cleanly (handles embedded newlines & escaped quotes). */
export function parseCsv(csvText = "") {
  const rows = [];
  let row = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cur);
      cur = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && csvText[i + 1] === "\n") i++;
      row.push(cur);
      rows.push(row);
      row = [];
      cur = "";
    } else {
      cur += ch;
    }
  }
  if (cur.length > 0 || row.length > 0) {
    row.push(cur);
    rows.push(row);
  }
  return rows;
}

function parseShorthandNum(token) {
  const clean = String(token || "").replace(/,/g, "").trim().toLowerCase();
  const match = clean.match(/^(-?\d+(?:\.\d+)?)\s*([km])?\+?$/);
  if (!match) return null;
  const base = Number(match[1]);
  if (!Number.isFinite(base)) return null;
  if (match[2] === "k") return Math.round(base * 1000);
  if (match[2] === "m") return Math.round(base * 1000000);
  return Math.round(base);
}

/**
 * Parse a sheet target cell such as `"100"`, `"20k"`, `"40-50"`, `"8000-10000"`,
 * `"3000+ increase"`, or descriptive text (`"Consistent growth..."`).
 */
export function parseTargetValue(raw) {
  const display = String(raw || "").replace(/\s+/g, " ").trim();
  if (!display) return { min: null, max: null, display: "" };

  // Range like "40-50" or "8000-10000"
  const rangeMatch = display.match(/^(\d+(?:\.\d+)?[km]?)\s*[–-]\s*(\d+(?:\.\d+)?[km]?)$/i);
  if (rangeMatch) {
    const min = parseShorthandNum(rangeMatch[1]);
    const max = parseShorthandNum(rangeMatch[2]);
    return { min, max, display };
  }

  // Leading number or shorthand like "3000+ increase", "20k", "50K+"
  const leadMatch = display.match(/^(\d+(?:,\d+)*(?:\.\d+)?\s*[km]?\+?)/i);
  if (leadMatch) {
    const min = parseShorthandNum(leadMatch[1]);
    if (min != null) {
      return { min, max: min, display };
    }
  }

  return { min: null, max: null, display };
}

function normalizeBrandIdentity(brandCell) {
  const clean = String(brandCell || "").replace(/\s+/g, " ").trim();
  const lower = clean.toLowerCase();

  let brandKey = "other";
  let brandLabel = clean.split(/[-–]/)[0]?.trim() || clean;
  if (lower.includes("ccws")) {
    brandKey = "ccws";
    brandLabel = "CCWS";
  } else if (lower.includes("ccis")) {
    brandKey = "ccis";
    brandLabel = "CCIS";
  } else if (lower.includes("skillizee") || lower.includes("skilli")) {
    brandKey = "skillizee";
    brandLabel = "SkilliZee";
  } else if (lower.includes("lata")) {
    brandKey = "lata-maam";
    brandLabel = "Lata Ma'am";
  } else {
    brandKey = lower.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "brand";
  }

  const platform = lower.includes("youtube")
    ? "youtube"
    : lower.includes("instagram") || lower.includes("insta")
    ? "instagram"
    : "social";

  return { raw: clean, brandKey, brandLabel, platform };
}

function normalizeMetricKey(metricCell, platform) {
  const clean = String(metricCell || "").replace(/\s+/g, " ").trim();
  const lower = clean.toLowerCase();

  if (platform === "instagram") {
    if (lower.includes("follower")) return "followers_growth";
    if (lower.includes("impression") || lower.includes("view") || lower.includes("reach")) return "impressions";
    if (lower.includes("engagement") || lower.includes("interaction")) return "engagement";
    if (/\bposts?\b/.test(lower)) return "posts";
  }
  if (platform === "youtube") {
    if (lower.includes("sub")) return "subscribers";
    if (lower.includes("view")) return "views";
    if (lower.includes("like")) return "likes";
    if (/\bvideos?\b/.test(lower)) return "videos";
  }
  return lower.replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") || "metric";
}

/**
 * Parse the `Target Dashboard` sheet CSV into structured rows per Brand + Platform.
 */
export function parseTargetDashboardCsv(csvText = "") {
  const grid = parseCsv(csvText);
  if (!grid.length) return [];

  // Header row is usually row 0; normalize cell headers to locate columns flexibly
  const headerRow = grid[0].map((c) => String(c || "").replace(/\s+/g, " ").trim());
  const colIdx = (pattern, fallback) => {
    const idx = headerRow.findIndex((h) => pattern.test(h.toLowerCase()));
    return idx >= 0 ? idx : fallback;
  };

  const brandCol = colIdx(/^brand$/, 1);
  const metricCol = colIdx(/^metric$/, 2);
  const weeklyCol = colIdx(/^weekly target/, 3);
  const monthlyCol = colIdx(/^monthly target/, 4);
  const quarterCol = colIdx(/3-month/, 5);
  const yearCol = colIdx(/year-end/, 6);
  const sheetWeeklyCol = colIdx(/^average\s*weekly/, 8);
  const sheetMonthlyCol = colIdx(/^average\s*monthly/, 9);

  let currentBrand = null;
  const items = [];

  for (let r = 1; r < grid.length; r++) {
    const row = grid[r];
    if (!row || !row.length) continue;

    const brandText = String(row[brandCol] || "").replace(/\s+/g, " ").trim();
    if (brandText) {
      currentBrand = normalizeBrandIdentity(brandText);
    }

    const metricName = String(row[metricCol] || "").replace(/\s+/g, " ").trim();
    if (!currentBrand || !metricName) continue;

    const weekly = parseTargetValue(row[weeklyCol]);
    const monthly = parseTargetValue(row[monthlyCol]);
    const quarter = parseTargetValue(row[quarterCol]);
    const yearEnd = parseTargetValue(row[yearCol]);
    const sheetReportedWeekly = parseTargetValue(row[sheetWeeklyCol]).min;
    const sheetReportedMonthly = parseTargetValue(row[sheetMonthlyCol]).min;

    items.push({
      id: `${currentBrand.brandKey}__${currentBrand.platform}__${normalizeMetricKey(metricName, currentBrand.platform)}`,
      brandKey: currentBrand.brandKey,
      brandLabel: currentBrand.brandLabel,
      sectionTitle: currentBrand.raw,
      platform: currentBrand.platform,
      metricKey: normalizeMetricKey(metricName, currentBrand.platform),
      metricLabel: metricName,
      weekly,
      monthly,
      quarter,
      yearEnd,
      sheetReportedWeekly,
      sheetReportedMonthly,
      // Podcast targets are for the Podcasts section, never for the school named beside them.
      ...(/podcast/i.test(currentBrand.raw) && { podcast: true }),
    });
  }

  return items;
}

/**
 * Evaluate live measured `actual` against a parsed target `{ min, max, display }`.
 */
export function evaluateTargetProgress(actual, targetSpec) {
  const numericTarget = targetSpec?.min ?? null;
  if (actual == null || !Number.isFinite(Number(actual))) {
    return {
      actual: null,
      targetMin: numericTarget,
      targetMax: targetSpec?.max ?? null,
      targetDisplay: targetSpec?.display || "—",
      pct: null,
      status: numericTarget != null ? "no-data" : "qualitative",
    };
  }
  const numActual = Number(actual);
  if (!numericTarget || numericTarget <= 0) {
    return {
      actual: numActual,
      targetMin: null,
      targetMax: null,
      targetDisplay: targetSpec?.display || "—",
      pct: null,
      status: "qualitative",
    };
  }
  const pct = Math.round((numActual / numericTarget) * 1000) / 10;
  const status = pct >= 100 ? "achieved" : pct >= 70 ? "on-track" : "behind";
  return {
    actual: numActual,
    targetMin: numericTarget,
    targetMax: targetSpec?.max ?? numericTarget,
    targetDisplay: targetSpec?.display || String(numericTarget),
    pct,
    status,
  };
}

/** The tool account a sheet brand refers to, or null. */
export function matchAccountForBrandKey(brandKey, accounts) {
  const exact = accounts.find((a) => a.id === brandKey);
  if (exact) return exact;
  if (brandKey === "lata-maam") {
    return accounts.find((a) => /lata/i.test(a.id) || /lata/i.test(a.name)) || null;
  }
  return (
    accounts.find(
      (a) => a.id.includes(brandKey) || a.name.toLowerCase().includes(brandKey)
    ) || null
  );
}

// Agreed targets the tab hasn't caught up with: the old cell, then the target to use.
// Any other value typed in the tab wins.
const REVISED_TARGETS = {
  ccis__instagram__engagement: { weekly: ["4k", "800"], monthly: ["15k", "3000"] },
  "lata-maam__instagram__engagement": { weekly: ["2k", "500"], monthly: ["5k", "1250"] },
};

export function applyRevisedTargets(rows) {
  return rows.map((row) => {
    const revised = Object.entries(REVISED_TARGETS[row.id] || {}).filter(([period, [old]]) => row[period].display.toLowerCase() === old);
    return revised.length ? { ...row, ...Object.fromEntries(revised.map(([period, [, target]]) => [period, parseTargetValue(target)])) } : row;
  });
}

export async function fetchTargetSheetRows() {
  const url = getTargetSheetCsvUrl();
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    throw new Error(`Google Sheet fetch failed (${res.status}). Ensure the Target Dashboard tab is shared with view access.`);
  }
  const csv = await res.text();
  return applyRevisedTargets(parseTargetDashboardCsv(csv));
}

const SHEET_CACHE_TTL_MS = 10 * 60 * 1000;
const sheetMemCache =
  globalThis.__skzTargetSheetCache ||
  (globalThis.__skzTargetSheetCache = { rows: null, fetchedAt: null, fetchedAtMs: 0, inFlight: null });

/** Podcast targets apart from the branches' own rows. */
export function splitSheetRows(all) {
  return { rows: all.filter((r) => !r.podcast), podcastRows: all.filter((r) => r.podcast) };
}

/** Sheet rows, cached in memory for 10 minutes. */
export async function loadTargetSheetCached(forceRefresh) {
  const now = Date.now();
  if (
    !forceRefresh &&
    sheetMemCache.rows &&
    now - sheetMemCache.fetchedAtMs < SHEET_CACHE_TTL_MS
  ) {
    return { ...splitSheetRows(sheetMemCache.rows), fetchedAt: sheetMemCache.fetchedAt };
  }
  if (!forceRefresh && sheetMemCache.inFlight) {
    return sheetMemCache.inFlight;
  }
  sheetMemCache.inFlight = (async () => {
    const rows = await fetchTargetSheetRows();
    const fetchedAt = new Date().toISOString();
    sheetMemCache.rows = rows;
    sheetMemCache.fetchedAt = fetchedAt;
    sheetMemCache.fetchedAtMs = Date.now();
    return { ...splitSheetRows(rows), fetchedAt };
  })();
  try {
    return await sheetMemCache.inFlight;
  } finally {
    sheetMemCache.inFlight = null;
  }
}
