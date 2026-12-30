import { NextResponse } from "next/server";
import { loadTargetEditor } from "@/lib/meta/target-report-data";
import { requireReportUser } from "@/lib/report-auth";
import { validateSetTargets } from "@/lib/report-targets";
import { saveSetTargets } from "@/lib/report-targets-store";

export const dynamic = "force-dynamic";

const failed = (error, message) => {
  console.error("[Report Targets]", error);
  return NextResponse.json({ ok: false, error: message }, { status: 500 });
};

/** GET: every metric with its usual and set target for the last, this and the next week and month. */
export async function GET(req) {
  const auth = await requireReportUser(req, { targets: true });
  if (auth.response) return auth.response;
  try {
    return NextResponse.json({ ok: true, ...(await loadTargetEditor()) });
  } catch (error) {
    return failed(error, "The targets couldn't be loaded. Please try again.");
  }
}

/** POST { id, targets: { [rowId]: text } }: set targets for one period; an empty text goes back to the usual one. */
export async function POST(req) {
  const auth = await requireReportUser(req, { targets: true });
  if (auth.response) return auth.response;
  try {
    const checked = validateSetTargets(await req.json().catch(() => ({})), await loadTargetEditor());
    if (checked.error) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
    await saveSetTargets(checked.value, auth.user.email);
    return NextResponse.json({ ok: true, ...(await loadTargetEditor()) });
  } catch (error) {
    return failed(error, "The targets couldn't be saved. Please try again.");
  }
}
