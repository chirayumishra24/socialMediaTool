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
  FALLBACK_SECRET: "", // Optional fallback if not using Script Properties
  PODCAST_KEYWORD: "podcast", // Use "all" to count all weekly posts instead of podcast filter
  SCHOOL_TABS: {
    skillizee: "SkilliZee",
    ccis: "CCIS",
    ccws: "CCWS",
    "lata-maam": "Lata Ma'am",
  },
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
    .addItem("Enable Hourly Auto-Sync (All 4 Tabs)", "installHourlyTrigger")
    .addSeparator()
    .addItem("Save Daily History Snapshot Now", "runDailySnapshotInteractive")
    .addItem("Enable Daily History Snapshot", "installDailySnapshotTrigger")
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

/** Hourly trigger target — keeps all 4 school tabs synced automatically. */
function syncAllBrandsScheduled() {
  syncAllSchools({ forceRefresh: true });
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
  SpreadsheetApp.getUi().alert("Hourly auto-sync enabled for all 4 school tabs (SkilliZee, CCIS, CCWS, Lata Ma'am).");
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
