/**
 * Google Apps Script — School-Wise Real-Time Weekly Sync (Separate Tab per School)
 *
 * Paste this into Extensions -> Apps Script inside your Google Sheet.
 *
 * Creates & updates 4 dedicated tabs automatically:
 *   - "SkilliZee"  (accountId: "skillizee")
 *   - "CCIS"       (accountId: "ccis")
 *   - "CCWS"       (accountId: "ccws")
 *   - "Lata Ma'am" (accountId: "lata-maam")
 *
 * Each tab layout:
 *   Row 4: Column headers (Col B: #, Col C: Metric, Col D: Value, Col E: Notes / Breakdown)
 *   Rows 5-13: 9 measured weekly metrics from /api/sheets/weekly-report
 *   Row 15: Last synced window & timestamp
 */

const CONFIG = {
  API_BASE_URL: "https://social-media-tool--skillizee-products.asia-southeast1.hosted.app",
  // Store SMT_CRON_SECRET in Project Settings -> Script Properties (recommended)
  SECRET_PROPERTY_KEY: "SMT_CRON_SECRET",
  FALLBACK_SECRET: "", // Optional fallback if not using Script Properties
  PODCAST_KEYWORD: "podcast", // Use "all" to include all weekly posts instead of podcast filter
  HEADER_TITLE_ROW: 4,
  START_ROW: 5,
  INDEX_COL: 2,  // Column B
  HEADER_COL: 3, // Column C
  VALUE_COL: 4,  // Column D
  NOTE_COL: 5,   // Column E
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
    .addSeparator()
    .addItem("Sync SkilliZee Tab", "syncSkillizee")
    .addItem("Sync CCIS Tab", "syncCcis")
    .addItem("Sync CCWS Tab", "syncCcws")
    .addItem("Sync Lata Ma'am Tab", "syncLataMaam")
    .addSeparator()
    .addItem("Enable Hourly Auto-Sync (All 4 Tabs)", "installHourlyTrigger")
    .addToUi();
}

function syncAllSchoolsInteractive() {
  syncAllSchools({ forceRefresh: true });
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

function writeReportToSheet_(sheet, created, report) {
  const tabTitle = report.accountName || report.accountId;

  // Column headers in Row 4
  sheet.getRange(CONFIG.HEADER_TITLE_ROW, CONFIG.INDEX_COL).setValue("#");
  sheet.getRange(CONFIG.HEADER_TITLE_ROW, CONFIG.HEADER_COL).setValue(tabTitle + " — Weekly Social Media Metric");
  sheet.getRange(CONFIG.HEADER_TITLE_ROW, CONFIG.VALUE_COL).setValue("Value (" + report.window.startDate + " to " + report.window.endDate + ")");
  sheet.getRange(CONFIG.HEADER_TITLE_ROW, CONFIG.NOTE_COL).setValue("Weekly Net Change / Breakdown");

  const headerRange = sheet.getRange(CONFIG.HEADER_TITLE_ROW, CONFIG.INDEX_COL, 1, 4);
  headerRange.setFontWeight("bold").setBackground("#0F2942").setFontColor("#FFFFFF");

  const rows = report.rows || [];
  rows.forEach(function (row, i) {
    const targetRow = CONFIG.START_ROW + i;
    sheet.getRange(targetRow, CONFIG.INDEX_COL).setValue(row.index);
    sheet.getRange(targetRow, CONFIG.HEADER_COL).setValue(row.label);
    sheet
      .getRange(targetRow, CONFIG.VALUE_COL)
      .setValue(row.value !== null && row.value !== undefined ? row.value : "N/A");

    let extra = row.note || "";
    if (row.weeklyNetChange !== undefined && row.weeklyNetChange !== null) {
      extra = "7d Net: " + (row.weeklyNetChange >= 0 ? "+" : "") + row.weeklyNetChange + " | " + extra;
    } else if (row.measuredFallback !== undefined && row.measuredFallback !== null) {
      extra = "YT Views Fallback: " + row.measuredFallback + " | " + extra;
    }
    sheet.getRange(targetRow, CONFIG.NOTE_COL).setValue(extra);
  });

  // Timestamp footer in Row 15
  const footerRow = CONFIG.START_ROW + rows.length + 1;
  sheet
    .getRange(footerRow, CONFIG.HEADER_COL)
    .setValue("Last synced (" + tabTitle + " | " + report.window.startDate + " to " + report.window.endDate + ")");
  sheet.getRange(footerRow, CONFIG.VALUE_COL).setValue(new Date());

  if (created) {
    sheet.setColumnWidth(CONFIG.INDEX_COL, 50);
    sheet.setColumnWidth(CONFIG.HEADER_COL, 460);
    sheet.setColumnWidth(CONFIG.VALUE_COL, 170);
    sheet.setColumnWidth(CONFIG.NOTE_COL, 380);
  }
}

/** Fetches `?accountId=all` in one request and updates all 4 school tabs. */
function syncAllSchools(options) {
  const payload = fetchWeeklyReports_("all", options);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const reports = payload.accounts || [];

  reports.forEach(function (report) {
    const tabName = CONFIG.SCHOOL_TABS[report.accountId] || report.accountName || report.accountId;
    const res = getOrCreateSchoolSheet_(ss, tabName);
    writeReportToSheet_(res.sheet, res.created, report);
  });
}

/** Syncs a single school/brand into its own dedicated sheet tab. */
function syncSingleSchool(accountId, options) {
  const payload = fetchWeeklyReports_(accountId, options);
  const report = (payload.accounts && payload.accounts[0]) || payload;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const tabName = CONFIG.SCHOOL_TABS[accountId] || report.accountName || accountId;
  const res = getOrCreateSchoolSheet_(ss, tabName);
  writeReportToSheet_(res.sheet, res.created, report);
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
