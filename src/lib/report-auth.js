import { NextResponse } from "next/server";
import { getUserByEmail } from "@/lib/db";
import { requireSession } from "@/lib/auth/session";
import { canOpenReport, canSetTargets, isReportAdmin } from "@/lib/report-access";

/**
 * Route guard for the target report. Report access is read from the user store,
 * not the cookie, so a change made in Admin -> Users applies on the next request.
 *   requireReportUser(req)                 — someone with at least one branch
 *   requireReportUser(req, { admin: true }) — a report admin (shared links)
 *   requireReportUser(req, { targets: true }) — someone who may set targets
 *
 * @returns {Promise<{ user: object } | { response: NextResponse }>}
 */
export async function requireReportUser(req, { admin = false, targets = false } = {}) {
  const auth = requireSession(req, { anyUser: true });
  if (auth.response) return auth;

  const user = await getUserByEmail(auth.session.sub);
  if (!user) return { response: NextResponse.json({ ok: false, error: "Not signed in" }, { status: 401 }) };
  if (targets && !canSetTargets(user)) {
    return { response: NextResponse.json({ ok: false, error: "You can't set targets" }, { status: 403 }) };
  }
  if (admin ? !isReportAdmin(user) : !canOpenReport(user)) {
    const error = admin ? "Only report admins can manage shared links" : "No report has been given to you yet";
    return { response: NextResponse.json({ ok: false, error }, { status: 403 }) };
  }
  return { user };
}
