import { NextResponse } from "next/server";
import { isShareExpired, isShareToken, isShareableWeek, toSharedReport } from "@/lib/report-share-core";
import { getShare } from "@/lib/report-share-store";
import { resolveReportWindows } from "@/lib/target-report";
import { loadTargetReport } from "@/lib/meta/target-report-data";
import { loadPodcastReport } from "@/lib/podcast-data";
import { PODCASTS_KEY } from "@/lib/report-access";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

// Visitors share one cached copy, so opening a link can't use up Meta's quota.
const MAX_AGE_MS = 3 * 60 * 60 * 1000;

const reply = (body, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" } });

/**
 * GET /api/shared-report/<token>?week=YYYY-MM-DD — public, read-only.
 * The token is the credential. Returns only the branches and platforms the
 * link was made for, for the last few complete weeks.
 */
export async function GET(req, { params }) {
  const { token } = await params;
  try {
    const share = isShareToken(token) ? await getShare(token) : null;
    // One answer for wrong, expired and turned-off links.
    if (!share || isShareExpired(share)) return reply({ ok: false, error: "This link is no longer active." }, 404);

    const windows = resolveReportWindows(new URL(req.url).searchParams.get("week"));
    if (!windows || !isShareableWeek(windows.week.startDate)) {
      return reply({ ok: false, error: "That week isn't available." }, 400);
    }

    const [report, podcasts] = await Promise.all([
      loadTargetReport(windows, { maxAgeMs: MAX_AGE_MS, include: (brandKey) => share.brandKeys.includes(brandKey) }),
      share.brandKeys.includes(PODCASTS_KEY) ? loadPodcastReport(windows, { maxAgeMs: MAX_AGE_MS }) : null,
    ]);
    return reply({ ok: true, ...toSharedReport({ ...report, podcasts }, share) });
  } catch (error) {
    console.error("[Shared Report] Error:", error);
    return reply({ ok: false, error: "The report couldn't be loaded. Please try again later." }, 500);
  }
}
