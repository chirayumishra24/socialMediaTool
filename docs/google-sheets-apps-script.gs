/**
 * Google Apps Script — Real-time Weekly Report Sync for SkilliZee Social Suite
 *
 * Paste this into Extensions -> Apps Script inside your Google Sheet.
 *
 * Expected sheet layout (matches rows 5-13):
 *   Col B (2): Serial no. (1..9)
 *   Col C (3): Header label
 *   Col D (4): Value for the selected brand & week
 *   Col E (5): Weekly net change / breakdown note
 */

const CONFIG = {
  API_BASE_URL: "https://social-media-tool--skillizee-products.asia-southeast1.hosted.app",
  // Store SMT_CRON_SECRET in Script Properties (recommended) OR paste temporarily below:
  SECRET_PROPERTY_KEY: "SMT_CRON_SECRET",
  FALLBACK_SECRET: "", // Optional if not using Script Properties
  DEFAULT_ACCOUNT_ID: "skillizee", // "skillizee", "ccis", "lata-maam", "ccws", or "all"
  PODCAST_KEYWORD: "podcast", // Use "all" to count all weekly posts instead of keyword filter
  START_ROW: 5,
  HEADER_COL: 3, // Column C
  VALUE_COL: 4,  // Column D
  NOTE_COL: 5,   // Column E
};

function getApiSecret_() {
  const prop = PropertiesService.getScriptProperties().getProperty(CONFIG.SECRET_PROPERTY_KEY);
  const secret = (prop || CONFIG.FALLBACK_SECRET || "").trim();
  if (!secret) {
    throw new Error(
      "Missing SMT_CRON_SECRET. Go to Project Settings -> Script Properties and add SMT_CRON_SECRET."
    );
  }
  return secret;
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("SkilliZee Sync")
    .addItem("Sync SkilliZee (Rolling 7 Days)", "syncSkillizee")
    .addItem("Sync CCIS (Rolling 7 Days)", "syncCcis")
    .addItem("Sync Lata Ma'am (Rolling 7 Days)", "syncLataMaam")
    .addItem("Sync CCWS (Rolling 7 Days)", "syncCcws")
    .addSeparator()
    .addItem("Enable Hourly Auto-Sync", "installHourlyTrigger")
    .addToUi();
}

function syncSkillizee() {
  syncWeeklyReportForAccount("skillizee", SpreadsheetApp.getActiveSpreadsheet().getActiveSheet().getName());
}

function syncCcis() {
  syncWeeklyReportForAccount("ccis", SpreadsheetApp.getActiveSpreadsheet().getActiveSheet().getName());
}

function syncLataMaam() {
  syncWeeklyReportForAccount("lata-maam", SpreadsheetApp.getActiveSpreadsheet().getActiveSheet().getName());
}

function syncCcws() {
  syncWeeklyReportForAccount("ccws", SpreadsheetApp.getActiveSpreadsheet().getActiveSheet().getName());
}

/**
 * Scheduled hourly trigger entry point — update the sheet/tab mappings below
 * to sync multiple brand tabs automatically!
 */
function syncAllBrandsScheduled() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  // Map tab names to accountIds if you have separate tabs per brand,
  // or edit to match your exact tab names:
  const activeTab = ss.getActiveSheet().getName();
  syncWeeklyReportForAccount(CONFIG.DEFAULT_ACCOUNT_ID, activeTab, { forceRefresh: true });
}

function syncWeeklyReportForAccount(accountId, sheetName, options) {
  const opts = options || {};
  const secret = getApiSecret_();
  const params = [
    "accountId=" + encodeURIComponent(accountId || CONFIG.DEFAULT_ACCOUNT_ID),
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

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = sheetName ? ss.getSheetByName(sheetName) || ss.getActiveSheet() : ss.getActiveSheet();
  const rows = payload.rows || [];

  rows.forEach(function (row, i) {
    const targetRow = CONFIG.START_ROW + i;
    sheet.getRange(targetRow, CONFIG.HEADER_COL - 1).setValue(row.index);
    sheet.getRange(targetRow, CONFIG.HEADER_COL).setValue(row.label);
    sheet.getRange(targetRow, CONFIG.VALUE_COL).setValue(row.value !== null && row.value !== undefined ? row.value : "N/A");

    let extra = row.note || "";
    if (row.weeklyNetChange !== undefined && row.weeklyNetChange !== null) {
      extra = "7d Net: " + (row.weeklyNetChange >= 0 ? "+" : "") + row.weeklyNetChange + " | " + extra;
    } else if (row.measuredFallback !== undefined && row.measuredFallback !== null) {
      extra = "YT Views Fallback: " + row.measuredFallback + " | " + extra;
    }
    sheet.getRange(targetRow, CONFIG.NOTE_COL).setValue(extra);
  });

  // Timestamp footer in Row 15
  sheet.getRange(CONFIG.START_ROW + rows.length + 1, CONFIG.HEADER_COL).setValue(
    "Last synced (" + (payload.accountName || accountId) + " | " + payload.window.startDate + " to " + payload.window.endDate + ")"
  );
  sheet.getRange(CONFIG.START_ROW + rows.length + 1, CONFIG.VALUE_COL).setValue(new Date());
}

function installHourlyTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  existing.forEach(function (t) {
    if (t.getHandlerFunction() === "syncAllBrandsScheduled") {
      ScriptApp.deleteTrigger(t);
    }
  });
  ScriptApp.newTrigger("syncAllBrandsScheduled").timeBased().everyHours(1).create();
  SpreadsheetApp.getUi().alert("Hourly auto-sync enabled for syncAllBrandsScheduled().");
}
