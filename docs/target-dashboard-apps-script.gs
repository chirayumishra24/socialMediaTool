/**
 * Google Apps Script — Target Dashboard report
 *
 * For the targets spreadsheet only. It is separate from
 * google-sheets-apps-script.gs, which belongs to a different spreadsheet.
 *
 * Setup, once, in the spreadsheet that has the "Target Dashboard" tab:
 *   1. Extensions -> Apps Script. Paste this whole file and save.
 *   2. Project Settings -> Script Properties -> add SMT_CRON_SECRET, with the
 *      same value as in the other spreadsheet's script.
 *   3. Reload the spreadsheet. Use the menu "Target Report" -> "Update now"
 *      and approve the permissions.
 *   4. "Target Report" -> "Turn on automatic updates" (every 6 hours).
 *
 * It fills the tab with the last complete week and the 28 days ending with it.
 * It writes four columns, found by their header, on rows it recognises by
 * Brand and Metric: "Unfollowers" and "Boosted post (which and when)", which it
 * adds in front of "Average Weekly" the first time, and the two "Average"
 * columns. A branch the tab doesn't have yet (CCWS) is added once below the
 * last row, with blank targets to fill in. Everything else in the tab, and
 * every other tab, is left alone.
 *
 * @OnlyCurrentDoc
 */

const CONFIG = {
  API_BASE_URL: "https://social-media-tool--skillizee-products.asia-southeast1.hosted.app",
  SECRET_PROPERTY_KEY: "SMT_CRON_SECRET",
  TAB: "Target Dashboard",
};

function getApiSecret_() {
  const secret = (PropertiesService.getScriptProperties().getProperty(CONFIG.SECRET_PROPERTY_KEY) || "").trim();
  if (!secret) {
    throw new Error("Missing SMT_CRON_SECRET. Open Project Settings -> Script Properties and add SMT_CRON_SECRET.");
  }
  return secret;
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Target Report")
    .addItem("Update now", "syncTargetDashboardInteractive")
    .addItem("Turn on automatic updates (every 6 hours)", "installTargetTrigger")
    .addToUi();
}

/** Trigger target. If it fails, Google emails the person who turned it on. */
function syncTargetDashboardScheduled() {
  syncTargetDashboard();
}

function installTargetTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "syncTargetDashboardScheduled") ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger("syncTargetDashboardScheduled").timeBased().everyHours(6).create();
  SpreadsheetApp.getUi().alert("Automatic updates are on. The Target Dashboard tab updates every 6 hours.");
}

const TARGET_EXTRA_COLUMNS = [
  { header: "Unfollowers", key: "unfollowers", width: 130 },
  { header: "Boosted post (which and when)", key: "boosts", width: 260 },
];
const TARGET_NOTE_PREFIX = "SkilliZee Sync: ";

function syncTargetDashboardInteractive() {
  const result = syncTargetDashboard({ forceRefresh: true });
  SpreadsheetApp.getUi().alert("Target Dashboard updated for " + result.label + " (" + result.updated + " rows).");
}

function fetchTargetReport_(options) {
  const opts = options || {};
  const url = CONFIG.API_BASE_URL + "/api/cron/target-report" + (opts.forceRefresh ? "?refresh=true" : "");
  const response = UrlFetchApp.fetch(url, {
    method: "get",
    headers: { Authorization: "Bearer " + getApiSecret_(), Accept: "application/json" },
    muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  const payload = JSON.parse(response.getContentText() || "{}");
  if (status < 200 || status >= 300 || !payload.ok) {
    throw new Error("Target report failed (" + status + "): " + (payload.error || response.getContentText()));
  }
  return payload;
}

function normalizeText_(value) {
  return String(value == null ? "" : value).replace(/\s+/g, " ").trim().toLowerCase();
}

/** "Dec 7 - 13" or "Nov 30 - Dec 6", as the team writes it in the header. */
function shortRange_(startDate, endDate) {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const s = startDate.split("-").map(Number);
  const e = endDate.split("-").map(Number);
  return months[s[1] - 1] + " " + s[2] + " - " + (s[1] === e[1] ? "" : months[e[1] - 1] + " ") + e[2];
}

/** Text from a post caption must never be read by Sheets as a formula. */
function safeText_(value) {
  return typeof value === "string" && /^[=+\-@]/.test(value) ? "'" + value : value;
}

/** Adds our columns that are missing, in order, just before "Average Weekly". */
function addTargetColumns_(sheet) {
  TARGET_EXTRA_COLUMNS.forEach(function (c) {
    const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getDisplayValues()[0].map(normalizeText_);
    if (headers.indexOf(normalizeText_(c.header)) !== -1) return;
    const weekly = headers.findIndex(function (h) { return h.indexOf("average weekly") === 0; }) + 1;
    if (!weekly) return; // reported by syncTargetDashboard
    sheet.insertColumnBefore(weekly);
    sheet.getRange(1, weekly + 1, sheet.getLastRow(), 1).copyTo(sheet.getRange(1, weekly), { formatOnly: true });
    sheet.getRange(1, weekly).setValue(c.header);
    sheet.getRange(2, weekly, sheet.getLastRow() - 1, 1).setWrap(true).setHorizontalAlignment("left").setFontWeight("normal");
    sheet.setColumnWidth(weekly, c.width);
  });
}

/** Adds the rows of branches that the tab doesn't mention yet. */
function addMissingBranches_(sheet, rows) {
  const grid = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getDisplayValues();
  const headers = grid[0].map(normalizeText_);
  const brandCol = headers.indexOf("brand") + 1;
  const metricCol = headers.indexOf("metric") + 1;
  if (!brandCol || !metricCol) return; // reported by syncTargetDashboard
  const brands = grid.slice(1).map(function (r) { return normalizeText_(r[brandCol - 1]); });

  const blocks = {};
  rows.forEach(function (r) {
    if (!r.branchToAdd) return;
    const name = normalizeText_(r.branchToAdd);
    if (brands.some(function (b) { return b.indexOf(name) !== -1; })) return;
    (blocks[r.brand] = blocks[r.brand] || []).push(r.metric);
  });

  Object.keys(blocks).forEach(function (brand) {
    const metrics = blocks[brand];
    const start = sheet.getLastRow() + 2; // one empty row between blocks, as above
    const missingRows = start + metrics.length - 1 - sheet.getMaxRows();
    if (missingRows > 0) sheet.insertRowsAfter(sheet.getMaxRows(), missingRows);
    // Look like the last block that has the same platform.
    const platform = brand.toLowerCase().indexOf("youtube") !== -1 ? "youtube" : "instagram";
    const like = brands.reduce(function (last, b, i) { return b.indexOf(platform) !== -1 ? i + 2 : last; }, 0);
    if (like) {
      const width = sheet.getLastColumn();
      sheet.getRange(like, 1, metrics.length, width).copyTo(sheet.getRange(start, 1, metrics.length, width), { formatOnly: true });
    }
    sheet.getRange(start, brandCol, metrics.length, 1).merge();
    sheet.getRange(start, brandCol).setValue(brand);
    metrics.forEach(function (m, i) { sheet.getRange(start + i, metricCol).setValue(m); });
  });
}

function syncTargetDashboard(options) {
  const report = fetchTargetReport_(options);
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(CONFIG.TAB);
  if (!sheet) throw new Error('Tab "' + CONFIG.TAB + '" was not found. If the tab was renamed, change TAB at the top of this script.');

  addTargetColumns_(sheet);
  addMissingBranches_(sheet, report.rows);
  const all = sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn());
  const grid = all.getDisplayValues();
  const cellNotes = all.getNotes();
  const headers = grid[0].map(normalizeText_);
  const find = function (test) { return headers.findIndex(test) + 1; }; // 1-based, 0 = missing
  const brandCol = find(function (h) { return h === "brand"; });
  const metricCol = find(function (h) { return h === "metric"; });
  const weeklyCol = find(function (h) { return h.indexOf("average weekly") === 0; });
  const monthlyCol = find(function (h) { return h.indexOf("average monthly") === 0; });
  if (!brandCol || !metricCol || !weeklyCol || !monthlyCol) {
    throw new Error("Row 1 must have the columns Brand, Metric, Average Weekly and Average Monthly.");
  }

  const extras = TARGET_EXTRA_COLUMNS.map(function (c) {
    return { col: find(function (h) { return h === normalizeText_(c.header); }), key: c.key };
  });

  const weeklyHeader = "Average \nWeekly\n [" + shortRange_(report.week.startDate, report.week.endDate) + "]";
  const sameWeek = headers[weeklyCol - 1] === normalizeText_(weeklyHeader);

  const byRow = {};
  report.rows.forEach(function (r) { byRow[normalizeText_(r.brand) + "|" + normalizeText_(r.metric)] = r; });

  let brand = "";
  let updated = 0;
  for (let i = 1; i < grid.length; i++) {
    // Brand is a merged cell: only its first row has the text.
    if (normalizeText_(grid[i][brandCol - 1])) brand = normalizeText_(grid[i][brandCol - 1]);
    const row = byRow[brand + "|" + normalizeText_(grid[i][metricCol - 1])];
    if (!row) continue;

    [[weeklyCol, row.weekly], [monthlyCol, row.monthly]].forEach(function (cell) {
      const missing = cell[1] === null || cell[1] === undefined;
      // Keep a number someone typed in for this same week when we have none.
      if (missing && sameWeek && normalizeText_(grid[i][cell[0] - 1])) return;
      sheet.getRange(i + 1, cell[0]).setValue(missing ? "Not available" : cell[1]);
    });
    extras.forEach(function (c) {
      const value = row[c.key];
      sheet.getRange(i + 1, c.col).setValue(value === null || value === undefined ? "" : safeText_(value));
    });
    // The caveats go in a hover note, unless a person wrote a note there.
    const oldNote = cellNotes[i][weeklyCol - 1];
    if (!oldNote || oldNote.indexOf(TARGET_NOTE_PREFIX) === 0) {
      sheet.getRange(i + 1, weeklyCol).setNote(row.note ? TARGET_NOTE_PREFIX + row.note : "");
    }
    updated += 1;
  }
  if (!updated) throw new Error("No row in the tab matched a Brand and Metric from the tool.");

  // Last, so an interrupted run is never labelled as the new week.
  sheet.getRange(1, weeklyCol).setValue(weeklyHeader);
  sheet.getRange(1, monthlyCol).setValue("Average\nMonthly\n [" + shortRange_(report.month.startDate, report.month.endDate) + "]");
  return { updated: updated, label: report.week.label };
}
