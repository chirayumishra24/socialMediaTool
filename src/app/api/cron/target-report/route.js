import { NextResponse } from "next/server";
import { safeEqual } from "@/lib/auth/core";
import { describeBoost, describeBoostedTotals, resolveReportWindows } from "@/lib/target-report";
import { loadTargetReport } from "@/lib/meta/target-report-data";
import { loadPodcastSheetRows } from "@/lib/podcast-data";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET /api/cron/target-report?week=YYYY-MM-DD&refresh=true
 * The same report for the Google Sheet's Apps Script, which writes it into the
 * Target Dashboard tab. Auth: `Authorization: Bearer <CRON_SECRET>`.
 */
export async function GET(req) {
  const secret = process.env.CRON_SECRET || "";
  if (!secret) {
    return NextResponse.json({ ok: false, error: "CRON_SECRET is not configured" }, { status: 503 });
  }
  const presented = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
  if (!presented || !safeEqual(presented, secret)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const windows = resolveReportWindows(searchParams.get("week"));
  if (!windows) {
    return NextResponse.json({ ok: false, error: "week must be a past or current date (YYYY-MM-DD)" }, { status: 400 });
  }

  try {
    const force = searchParams.get("refresh") === "true";
    const report = await loadTargetReport(windows, { force, withAccounts: false });
    const podcastRows = await loadPodcastSheetRows(windows, { force });
    return NextResponse.json({
      ok: true,
      week: report.week,
      month: report.month,
      rows: [...report.rows.filter((r) => !r.extra).map((r) => ({
        brand: r.sheetBrand,
        metric: r.metricLabel,
        weekly: r.weekly.display,
        monthly: r.monthly.display,
        unfollowers: r.unfollowers,
        // Shown as a hover note on the Average Weekly cell.
        note: [r.removed ? `${r.removed} from boosted posts left out` : "", ...r.notes].filter(Boolean).join(". "),
        // Boosts belong to the branch, so they go on its first Instagram row.
        boosts:
          r.platform === "instagram" && r.metricKey === "followers_growth"
            ? [
                ...describeBoostedTotals(report.boosted.find((b) => b.brandKey === r.brandKey && b.platform === r.platform)),
                ...report.boosts.filter((b) => b.brandKey === r.brandKey).map(describeBoost),
              ].join("\n")
            : "",
      })), ...podcastRows],
    });
  } catch (error) {
    console.error("[Target Report Cron] Error:", error);
    return NextResponse.json({ ok: false, error: error.message || "Failed to load the report" }, { status: 500 });
  }
}
