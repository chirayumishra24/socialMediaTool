import { NextResponse } from "next/server";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";
import { listWorkflow, upsertWorkflowItems } from "@/lib/workflow-store";
import { isValidKind } from "@/lib/workflow-merge";

export const dynamic = "force-dynamic";

function failure(error) {
  if (error.code === "shared_storage_unavailable") {
    return NextResponse.json({ ok: false, code: error.code, error: error.message }, { status: 503 });
  }
  console.error("[Workflow API]", error.message);
  return NextResponse.json({ ok: false, error: error.message || "Workflow sync failed" }, { status: 500 });
}

/**
 * GET /api/workflow?accountId= — every shared workflow item for the account,
 * grouped by kind, tombstones included.
 */
export async function GET(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  const accountId = await resolveServerAccountId(new URL(req.url).searchParams.get("accountId"));
  if (!accountId) {
    return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
  }

  try {
    const kinds = await listWorkflow(accountId);
    return NextResponse.json({ ok: true, accountId, kinds, fetchedAt: new Date().toISOString() });
  } catch (error) {
    return failure(error);
  }
}

/**
 * POST /api/workflow — write items of one kind.
 * Body: { accountId, kind, items: [{ id, updatedAt, ...fields } | { id, deleted: true, updatedAt }] }
 * Returns: { ok, saved: string[], conflicts: object[], rejected: { id, error }[] }
 * A conflict means the server holds a newer copy; the client should adopt it.
 */
export async function POST(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  const body = await req.json().catch(() => ({}));
  const accountId = await resolveServerAccountId(body.accountId);
  if (!accountId) {
    return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
  }
  if (!isValidKind(body.kind)) {
    return NextResponse.json({ ok: false, error: "kind must be one of research, content, analysis, strategy" }, { status: 400 });
  }
  if (!Array.isArray(body.items)) {
    return NextResponse.json({ ok: false, error: "items must be an array" }, { status: 400 });
  }

  try {
    const result = await upsertWorkflowItems(accountId, body.kind, body.items, auth.session.sub);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (/At most \d+ items/.test(error.message)) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 400 });
    }
    return failure(error);
  }
}
