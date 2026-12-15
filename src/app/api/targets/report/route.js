import { NextResponse } from "next/server";
import { requireSession } from "@/lib/auth/session";
import { canAccessAccount } from "@/lib/auth/core";
import { resolveReportWindows } from "@/lib/target-report";
import { loadTargetReport } from "@/lib/meta/target-report-data";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * GET /api/targets/report?week=YYYY-MM-DD&refresh=true
 * Weekly target report for the branches this user may see. `week` is any day
 * of the wanted week; the default is the last complete one.
 */
export async function GET(req) {
  const auth = requireSession(req, { scope: "targets" });
  if (auth.response) return auth.response;

  const { searchParams } = new URL(req.url);
  const windows = resolveReportWindows(searchParams.get("week"));
  if (!windows) {
    return NextResponse.json({ ok: false, error: "week must be a past or current date (YYYY-MM-DD)" }, { status: 400 });
  }

  try {
    const report = await loadTargetReport(windows, {
      force: searchParams.get("refresh") === "true",
      include: (brandKey, account) => canAccessAccount(auth.session, account?.id || brandKey),
    });
    return NextResponse.json({ ok: true, ...report });
  } catch (error) {
    console.error("[Target Report API] Error:", error);
    return NextResponse.json({ ok: false, error: error.message || "Failed to load the report" }, { status: 500 });
  }
}
