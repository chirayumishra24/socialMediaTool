import { NextResponse } from "next/server";
import { requireReportUser } from "@/lib/report-auth";
import { validatePodcastSchool } from "@/lib/podcast-report";
import { setPodcastSchool } from "@/lib/podcast-store";

export const dynamic = "force-dynamic";

/** POST { videoId, school }: a report admin says which school an episode belongs to. */
export async function POST(req) {
  const auth = await requireReportUser(req, { admin: true });
  if (auth.response) return auth.response;
  const checked = validatePodcastSchool(await req.json().catch(() => ({})));
  if (checked.error) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
  try {
    await setPodcastSchool(checked.value, auth.user.email);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[Podcasts] Saving a school failed:", error);
    return NextResponse.json({ ok: false, error: "The school couldn't be saved" }, { status: 500 });
  }
}
