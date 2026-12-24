import { NextResponse } from "next/server";
import { listReportBrands } from "@/lib/meta/target-report-data";
import { canSeeBranch } from "@/lib/report-access";
import { requireReportUser } from "@/lib/report-auth";
import { isShareToken, validateShareInput } from "@/lib/report-share-core";
import { createShare, deleteShare, listShares } from "@/lib/report-share-store";

export const dynamic = "force-dynamic";

const requireAdmin = (req) => requireReportUser(req, { admin: true });

const failed = (error, message) => {
  console.error("[Report Shares]", error);
  return NextResponse.json({ ok: false, error: message }, { status: 500 });
};

const visibleBrands = async (user) => (await listReportBrands()).filter((b) => canSeeBranch(user, b.brandKey));

/** GET: the links, and the branches a new one can include. */
export async function GET(req) {
  const auth = await requireAdmin(req);
  if (auth.response) return auth.response;
  try {
    const [all, brands] = await Promise.all([listShares(), visibleBrands(auth.user)]);
    const shares = all.filter((s) => s.brandKeys.every((key) => canSeeBranch(auth.user, key)));
    return NextResponse.json({ ok: true, shares, brands });
  } catch (error) {
    return failed(error, "Failed to load share links");
  }
}

/** POST { name, brandKeys, platforms, expiresInDays }: create a link. */
export async function POST(req) {
  const auth = await requireAdmin(req);
  if (auth.response) return auth.response;
  try {
    const body = await req.json().catch(() => ({}));
    const checked = validateShareInput(body, (await visibleBrands(auth.user)).map((b) => b.brandKey));
    if (checked.error) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
    return NextResponse.json({ ok: true, share: await createShare(checked.value, auth.user.email) });
  } catch (error) {
    return failed(error, "Failed to create the link");
  }
}

/** DELETE ?token=…: turn a link off for good. */
export async function DELETE(req) {
  const auth = await requireAdmin(req);
  if (auth.response) return auth.response;
  const token = new URL(req.url).searchParams.get("token");
  if (!isShareToken(token)) return NextResponse.json({ ok: false, error: "Unknown link" }, { status: 400 });
  try {
    await deleteShare(token);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return failed(error, "Failed to turn the link off");
  }
}
