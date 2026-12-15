/**
 * Google Apps Script — School-Wise Horizontal Weekly Sync (4 Separate Tabs)
 *
 * Paste into Extensions -> Apps Script inside your Google Sheet.
 *
 * Creates & updates 4 separate tabs:
 *   - "SkilliZee"  (accountId: "skillizee")
 *   - "CCIS"       (accountId: "ccis")
 *   - "CCWS"       (accountId: "ccws")
 *   - "Lata Ma'am" (accountId: "lata-maam")
 *
 * Horizontal layout on every tab:
 *   Row 1: Week Start | Week End | [All 9 KPI Headers across Cols C..K] | YT Growth (7d & 28d %) | IG Growth (7d & 28d %) | Last Synced At
 *   Row 2+: One row per week (re-syncing the same week updates that row in place; new weeks append automatically)
 */

const CONFIG = {
  API_BASE_URL: "https://social-media-tool--skillizee-products.asia-southeast1.hosted.app",
  // Store SMT_CRON_SECRET in Project Settings -> Script Properties (recommended)
  SECRET_PROPERTY_KEY: "SMT_CRON_SECRET",
  // Comma-separated email addresses for alerts and the weekly report, stored in
  // Project Settings -> Script Properties as SMT_REPORT_RECIPIENTS.
  RECIPIENTS_PROPERTY_KEY: "SMT_REPORT_RECIPIENTS",
  FALLBACK_SECRET: "", // Optional fallback if not using Script Properties
  PODCAST_KEYWORD: "podcast", // Use "all" to count all weekly posts instead of podcast filter
  SCHOOL_TABS: {
    skillizee: "SkilliZee",
    ccis: "CCIS",
    ccws: "CCWS",
    "lata-maam": "Lata Ma'am",
  },
  // The targets file. The Google account running this script needs edit access.
  TARGET_SHEET_ID: "16GwaJyfdHChIDUo45hpQIL3Q4eY4mJCutSdr-_6pXsY",
  TARGET_TAB: "Target Dashboard",
};

function getApiSecret_() {
  const prop = PropertiesService.getScriptProperties().getProperty(CONFIG.SECRET_PROPERTY_KEY);
  const secret = (prop || CONFIG.FALLBACK_SECRET || "").trim();
  if (!secret) {
    throw new Error(
      "Missing SMT_CRON_SECRET. Open Project Settings -> Script Properties and add SMT_CRON_SECRET."
    );
  }
  return secret;
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("SkilliZee Sync")
    .addItem("Sync All Schools (4 Tabs)", "syncAllSchoolsInteractive")
    .addItem("Reset & Rebuild All 4 Tabs Clean", "resetAllSchoolsInteractive")
    .addSeparator()
    .addItem("Sync SkilliZee Tab", "syncSkillizee")
    .addItem("Sync CCIS Tab", "syncCcis")
    .addItem("Sync CCWS Tab", "syncCcws")
    .addItem("Sync Lata Ma'am Tab", "syncLataMaam")
    .addSeparator()
    .addItem("Update Target Dashboard", "syncTargetDashboardInteractive")
    .addSeparator()
    .addItem("Enable Hourly Auto-Sync (All 4 Tabs + Targets)", "installHourlyTrigger")
    .addSeparator()
    .addItem("Save Daily History Snapshot Now", "runDailySnapshotInteractive")
    .addItem("Enable Daily History Snapshot", "installDailySnapshotTrigger")
    .addSeparator()
    .addItem("Send Alerts Email Now", "sendAlertsInteractive")
    .addItem("Send Weekly Report Now", "sendWeeklyReportInteractive")
    .addItem("Enable Daily Alerts + Monday Weekly Report", "installReportTriggers")
    .addToUi();
}

function syncAllSchoolsInteractive() {
  syncAllSchools({ forceRefresh: true });
}

function resetAllSchoolsInteractive() {
  syncAllSchools({ forceRefresh: true, clearExisting: true });
}

function syncSkillizee() {
  syncSingleSchool("skillizee", { forceRefresh: true });
}

function syncCcis() {
  syncSingleSchool("ccis", { forceRefresh: true });
}

function syncCcws() {
  syncSingleSchool("ccws", { forceRefresh: true });
}

function syncLataMaam() {
  syncSingleSchool("lata-maam", { forceRefresh: true });
}

/**
 * Hourly trigger target — keeps all 4 school tabs and the Target Dashboard
 * synced automatically, and saves live Instagram stories (Meta drops them
 * after 24 hours).
 */
function syncAllBrandsScheduled() {
  try {
    captureStories_();
  } catch (err) {
    console.error("Stories capture failed: " + err.message);
  }
  try {
    syncTargetDashboard();
  } catch (err) {
    console.error("Target Dashboard update failed: " + err.message);
  }
  syncAllSchools({ forceRefresh: true });
}

function captureStories_() {
  const response = UrlFetchApp.fetch(CONFIG.API_BASE_URL + "/api/cron/stories-snapshot", {
    method: "post",
    headers: { Authorization: "Bearer " + getApiSecret_(), Accept: "application/json" },
    muteHttpExceptions: true,
  });
  const payload = JSON.parse(response.getContentText() || "{}");
  if (response.getResponseCode() >= 300 || !payload.ok) {
    throw new Error(payload.error || response.getContentText());
  }
  return payload;
}

function fetchWeeklyReports_(accountId, options) {
  const opts = options || {};
  const secret = getApiSecret_();
  const params = [
    "accountId=" + encodeURIComponent(accountId || "all"),
    "keyword=" + encodeURIComponent(opts.keyword || CONFIG.PODCAST_KEYWORD),
  ];
  if (opts.startDate) params.push("startDate=" + encodeURIComponent(opts.startDate));
  if (opts.endDate) params.push("endDate=" + encodeURIComponent(opts.endDate));
  if (opts.forceRefresh) params.push("refresh=true");

  const url = CONFIG.API_BASE_URL + "/api/sheets/weekly-report?" + params.join("&");
  const response = UrlFetchApp.fetch(url, {
    method: "get",
    headers: {
      Authorization: "Bearer " + secret,
      Accept: "application/json",
    },
    muteHttpExceptions: true,
  });

  const status = response.getResponseCode();
  const payload = JSON.parse(response.getContentText() || "{}");
  if (status < 200 || status >= 300 || !payload.ok) {
    throw new Error("Sync failed (" + status + "): " + (payload.error || response.getContentText()));
  }
  return payload;
}

function getOrCreateSchoolSheet_(ss, tabName) {
  let sheet = ss.getSheetByName(tabName);
  let created = false;
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
    created = true;
  }
  return { sheet: sheet, created: created };
}

function formatGrowthSummary_(row) {
  if (!row) return "—";
  const fmt = function (label, net, pct) {
    if (net === null || net === undefined) return null;
    const s = (net >= 0 ? "+" : "") + net;
    const p = pct !== null && pct !== undefined ? " (" + (pct >= 0 ? "+" : "") + pct.toFixed(2) + "%)" : "";
    return label + ": " + s + p;
  };
  const parts = [
    fmt("7d", row.weeklyNetChange, row.weeklyGrowthPct),
    fmt("28d", row.monthlyNetChange, row.monthlyGrowthPct),
  ].filter(Boolean);
  return parts.length ? parts.join(" | ") : (row.note || "—");
}

function ensureHeaderRow_(sheet, created, report) {
  const rows = report.rows || [];
  const headers = ["Week Start", "Week End"].concat(
    rows.map(function (r) {
      return r.label;
    }),
    ["YT Growth (7d & 28d %)", "IG Growth (7d & 28d %)", "Last Synced At"]
  );

  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange.setValues([headers]);
  headerRange
    .setFontWeight("bold")
    .setBackground("#0F2942")
    .setFontColor("#FFFFFF")
    .setWrap(true)
    .setVerticalAlignment("middle");
  sheet.setFrozenRows(1);

  if (created || sheet.getRowHeight(1) < 36) {
    sheet.setRowHeight(1, 44);
    sheet.setColumnWidth(1, 105);
    sheet.setColumnWidth(2, 105);
    for (let c = 3; c <= 2 + rows.length; c++) {
      sheet.setColumnWidth(c, 180);
    }
    sheet.setColumnWidth(3 + rows.length, 210);
    sheet.setColumnWidth(4 + rows.length, 210);
    sheet.setColumnWidth(5 + rows.length, 165);
  }
  return headers.length;
}

function findWeekRowIndex_(sheet, startDate, endDate) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return lastRow + 1;
  const existing = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
  for (let i = 0; i < existing.length; i++) {
    if (String(existing[i][0]).trim() === startDate && String(existing[i][1]).trim() === endDate) {
      return i + 2;
    }
  }
  return lastRow + 1;
}

function hasLegacyVerticalLayout_(sheet) {
  if (sheet.getLastRow() < 4) return false;
  const b4 = String(sheet.getRange(4, 2).getDisplayValue() || "").trim();
  const c4 = String(sheet.getRange(4, 3).getDisplayValue() || "").trim();
  const row15 = sheet.getLastRow() >= 15 ? String(sheet.getRange(15, 3).getDisplayValue() || "").trim() : "";
  return b4 === "#" || c4.indexOf("Weekly Social Media Metric") !== -1 || row15.indexOf("Last synced") === 0;
}

function writeHorizontalReportToSheet_(sheet, created, report, clearExisting) {
  let resetDone = false;
  if (clearExisting || hasLegacyVerticalLayout_(sheet)) {
    sheet.clear();
    resetDone = true;
  }

  const colCount = ensureHeaderRow_(sheet, created || resetDone, report);
  const rows = report.rows || [];
  const startDate = report.window.startDate;
  const endDate = report.window.endDate;
  const targetRow = findWeekRowIndex_(sheet, startDate, endDate);

  const values = rows.map(function (r) {
    if (r.value !== null && r.value !== undefined) return r.value;
    if (r.measuredFallback !== null && r.measuredFallback !== undefined) {
      return "N/A (Views: " + r.measuredFallback + ")";
    }
    return "N/A";
  });

  const byKey = {};
  rows.forEach(function (r) {
    byKey[r.key] = r;
  });

  const rowData = [startDate, endDate].concat(
    values,
    [
      formatGrowthSummary_(byKey.yt_weekly_subscribers),
      formatGrowthSummary_(byKey.ig_weekly_followers),
      new Date(),
    ]
  );

  // Keep Week Start & Week End as plain YYYY-MM-DD strings so matching stays exact
  sheet.getRange(targetRow, 1, 1, 2).setNumberFormat("@");
  sheet.getRange(targetRow, 1, 1, colCount).setValues([rowData]).setVerticalAlignment("middle");
}

/** Fetches `?accountId=all` in one call and updates all 4 school tabs horizontally. */
function syncAllSchools(options) {
  const opts = options || {};
  const payload = fetchWeeklyReports_("all", opts);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const reports = payload.accounts || [];

  reports.forEach(function (report) {
    const tabName = CONFIG.SCHOOL_TABS[report.accountId] || report.accountName || report.accountId;
    const res = getOrCreateSchoolSheet_(ss, tabName);
    writeHorizontalReportToSheet_(res.sheet, res.created, report, Boolean(opts.clearExisting));
  });
}

/** Syncs a single school/brand horizontally into its own dedicated sheet tab. */
function syncSingleSchool(accountId, options) {
  const opts = options || {};
  const payload = fetchWeeklyReports_(accountId, opts);
  const report = (payload.accounts && payload.accounts[0]) || payload;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tabName = CONFIG.SCHOOL_TABS[accountId] || report.accountName || accountId;
  const res = getOrCreateSchoolSheet_(ss, tabName);
  writeHorizontalReportToSheet_(res.sheet, res.created, report, Boolean(opts.clearExisting));
}

function installHourlyTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  existing.forEach(function (t) {
    if (t.getHandlerFunction() === "syncAllBrandsScheduled") {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger("syncAllBrandsScheduled").timeBased().everyHours(1).create();
  SpreadsheetApp.getUi().alert("Hourly auto-sync enabled for all 4 school tabs (SkilliZee, CCIS, CCWS, Lata Ma'am) and the Target Dashboard, including Instagram stories capture.");
}

// ─── Target Dashboard ────────────────────────────────────────────
// Fills the "Target Dashboard" tab of the targets file with the last complete
// week and the 28 days ending with it. It writes four columns, found by their
// header, on rows it recognises by Brand and Metric: the two below, which it
// adds in front of "Average Weekly" the first time, and the two "Average"
// columns. A branch the tab doesn't have yet (CCWS) is added once below the
// last row, with blank targets to fill in. Everything else in the tab, and
// every other tab, is left alone.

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
  const sheet = SpreadsheetApp.openById(CONFIG.TARGET_SHEET_ID).getSheetByName(CONFIG.TARGET_TAB);
  if (!sheet) throw new Error('Tab "' + CONFIG.TARGET_TAB + '" was not found in the targets file.');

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

// ─── Daily history snapshot ──────────────────────────────────────
// Saves yesterday's measured Instagram metrics and YouTube channel totals for
// every account, so the tool can chart history beyond what Meta keeps.

function runDailySnapshot_(options) {
  const opts = options || {};
  const params = ["accountId=" + encodeURIComponent(opts.accountId || "all")];
  if (opts.date) params.push("date=" + encodeURIComponent(opts.date));
  const url = CONFIG.API_BASE_URL + "/api/cron/daily-snapshot?" + params.join("&");
  const response = UrlFetchApp.fetch(url, {
    method: "post",
    headers: {
      Authorization: "Bearer " + getApiSecret_(),
      Accept: "application/json",
    },
    muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  const payload = JSON.parse(response.getContentText() || "{}");
  if (status < 200 || status >= 300 || !payload.ok) {
    throw new Error("Daily snapshot failed (" + status + "): " + (payload.error || response.getContentText()));
  }
  return payload;
}

function describeSnapshotResult_(payload) {
  return (payload.results || [])
    .map(function (r) {
      const ig = r.instagram && r.instagram.saved ? "IG saved" : "IG: " + ((r.instagram && r.instagram.reason) || "not saved");
      const yt = r.youtube && r.youtube.saved ? "YT saved" : "YT: " + ((r.youtube && r.youtube.reason) || "not saved");
      return (r.accountName || r.accountId) + " — " + ig + "; " + yt;
    })
    .join("\n");
}

function dailySnapshotScheduled() {
  runDailySnapshot_({});
}

function runDailySnapshotInteractive() {
  const payload = runDailySnapshot_({});
  SpreadsheetApp.getUi().alert("Daily history snapshot for " + payload.date + ":\n\n" + describeSnapshotResult_(payload));
}

function installDailySnapshotTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === "dailySnapshotScheduled") ScriptApp.deleteTrigger(t);
  });
  // 06:00–07:00 in the script's time zone: yesterday (UTC) is complete by then.
  ScriptApp.newTrigger("dailySnapshotScheduled").timeBased().everyDays(1).atHour(6).create();
  SpreadsheetApp.getUi().alert("Daily history snapshot enabled (runs every morning between 6 and 7).");
}

// ─── Alerts + weekly report emails ───────────────────────────────
// Sent with MailApp from the Google account that owns this Sheet.

function getRecipients_() {
  const raw = PropertiesService.getScriptProperties().getProperty(CONFIG.RECIPIENTS_PROPERTY_KEY) || "";
  const list = raw.split(",").map(function (e) { return e.trim(); }).filter(Boolean);
  if (!list.length) {
    throw new Error("Missing SMT_REPORT_RECIPIENTS. Open Project Settings -> Script Properties and add comma-separated email addresses.");
  }
  return list.join(",");
}

function fetchDigest_(withWorkbook) {
  const url = CONFIG.API_BASE_URL + "/api/cron/digest" + (withWorkbook ? "?workbook=1" : "");
  const response = UrlFetchApp.fetch(url, {
    method: "get",
    headers: { Authorization: "Bearer " + getApiSecret_(), Accept: "application/json" },
    muteHttpExceptions: true,
  });
  const status = response.getResponseCode();
  const payload = JSON.parse(response.getContentText() || "{}");
  if (status < 200 || status >= 300 || !payload.ok) {
    throw new Error("Digest failed (" + status + "): " + (payload.error || response.getContentText()));
  }
  return payload;
}

function escapeHtml_(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmt_(n) {
  return n === null || n === undefined ? "n/a" : Number(n).toLocaleString("en-IN");
}

function signed_(n) {
  return n === null || n === undefined ? "n/a" : (n > 0 ? "+" : "") + Number(n).toLocaleString("en-IN");
}

function alertsHtml_(alerts) {
  if (!alerts.length) return "<p>No alerts.</p>";
  const colors = { high: "#b91c1c", medium: "#b45309", low: "#475569" };
  return "<ul>" + alerts.map(function (a) {
    return "<li><b style='color:" + (colors[a.severity] || "#000") + "'>" + escapeHtml_(a.accountName) + "</b>: " +
      escapeHtml_(a.message) + (a.fix ? "<br><span style='color:#64748b'>" + escapeHtml_(a.fix) + "</span>" : "") + "</li>";
  }).join("") + "</ul>";
}

/** Daily: email only when there is something to act on. */
function sendDailyAlerts(options) {
  const opts = options || {};
  const digest = fetchDigest_(false);
  const actionable = digest.alerts.filter(function (a) { return a.severity !== "low"; });
  if (!actionable.length && !opts.always) return digest;
  MailApp.sendEmail({
    to: getRecipients_(),
    subject: "SM Tool alerts: " + actionable.length + " need attention",
    htmlBody: "<h3>Social Media Tool alerts</h3>" + alertsHtml_(digest.alerts) +
      "<p style='color:#64748b'>Generated " + escapeHtml_(digest.generatedAt) + "</p>",
  });
  return digest;
}

/** Weekly: summary table plus the same data as an Excel attachment. */
function sendWeeklyReport() {
  const digest = fetchDigest_(true);
  const rows = digest.summaries.map(function (s) {
    return "<tr><td><b>" + escapeHtml_(s.accountName) + "</b></td><td>" + fmt_(s.followers) + " (" + signed_(s.followersChange7) + ")</td><td>" +
      fmt_(s.views7) + "</td><td>" + fmt_(s.reach7) + "</td><td>" + fmt_(s.profileVisits7) + "</td><td>" + s.postsPublished7 + "</td><td>" +
      fmt_(s.ytSubscribers) + " (" + signed_(s.ytSubscribersChange7) + ")</td><td>" + s.daysCovered + "/7</td></tr>";
  }).join("");
  const table = "<table border='1' cellpadding='6' style='border-collapse:collapse;font-size:13px'>" +
    "<tr><th>Account</th><th>IG followers (7d change)</th><th>Views 7d</th><th>Reach 7d</th><th>Profile visits 7d</th><th>Posts 7d</th><th>YT subscribers (7d change)</th><th>Days of data</th></tr>" +
    rows + "</table>";
  const blob = Utilities.newBlob(Utilities.base64Decode(digest.workbookBase64),
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "sm_weekly_report_" + digest.generatedAt.slice(0, 10) + ".xlsx");
  MailApp.sendEmail({
    to: getRecipients_(),
    subject: "SM Tool weekly report — " + digest.generatedAt.slice(0, 10),
    htmlBody: "<h3>Weekly social media report</h3>" + table +
      "<p style='color:#64748b'>n/a = not measured (no saved history for those days or Meta refused the metric).</p>" +
      "<h4>Alerts</h4>" + alertsHtml_(digest.alerts),
    attachments: [blob],
  });
  return digest;
}

function sendAlertsInteractive() {
  const digest = sendDailyAlerts({ always: true });
  SpreadsheetApp.getUi().alert("Alerts email sent with " + digest.alerts.length + " alert(s).");
}

function sendWeeklyReportInteractive() {
  sendWeeklyReport();
  SpreadsheetApp.getUi().alert("Weekly report sent to " + getRecipients_() + ".");
}

function installReportTriggers() {
  getRecipients_(); // fail early if no recipients are set
  ScriptApp.getProjectTriggers().forEach(function (t) {
    const fn = t.getHandlerFunction();
    if (fn === "sendDailyAlerts" || fn === "sendWeeklyReport") ScriptApp.deleteTrigger(t);
  });
  // After the 6–7 am history snapshot, so alerts see yesterday's data.
  ScriptApp.newTrigger("sendDailyAlerts").timeBased().everyDays(1).atHour(8).create();
  ScriptApp.newTrigger("sendWeeklyReport").timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(9).create();
  SpreadsheetApp.getUi().alert("Daily alerts (8–9 am, only when something needs attention) and Monday weekly report (9–10 am) enabled.");
}
