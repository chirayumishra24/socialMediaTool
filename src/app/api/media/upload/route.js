import { NextResponse } from "next/server";
import { uploadPublicMedia, createDirectUpload, finalizeDirectUpload } from "@/lib/meta/media-upload";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/media/upload — Host a local file at a public URL.
 *
 * Body: multipart/form-data with `file`, optional `accountId`.
 * Returns: { ok: true, url } — the address to hand to /api/meta/publish.
 *
 * Instagram downloads media from a URL rather than accepting an upload, so a
 * file chosen in the browser must be hosted before it can be published.
 */
export async function POST(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    // Large files never pass through this function (Vercel caps request bodies
    // at 4.5 MB): the browser asks for a signed URL, PUTs the file straight to
    // Storage, then asks us to finalize it.
    if ((req.headers.get("content-type") || "").includes("application/json")) {
      const body = await req.json().catch(() => ({}));
      const accountId = await resolveServerAccountId(body.accountId);
      if (!accountId) {
        return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
      }
      if (body.action === "sign") {
        const signed = await createDirectUpload(
          { name: String(body.name || ""), type: String(body.type || ""), size: Number(body.size) || 0 },
          accountId
        );
        return NextResponse.json({ ok: true, ...signed });
      }
      if (body.action === "finalize") {
        const result = await finalizeDirectUpload(body.path, accountId);
        console.log(`[Media Upload] [${accountId}] Finalized direct upload ${result.path} (${result.size} bytes)`);
        return NextResponse.json({ ok: true, ...result });
      }
      return NextResponse.json({ ok: false, error: 'action must be "sign" or "finalize"' }, { status: 400 });
    }

    const form = await req.formData().catch(() => null);
    if (!form) {
      return NextResponse.json(
        { ok: false, error: "Expected multipart/form-data with a `file` field." },
        { status: 400 }
      );
    }

    const file = form.get("file");
    if (!file || typeof file === "string") {
      return NextResponse.json({ ok: false, error: "No file provided" }, { status: 400 });
    }

    const accountId = await resolveServerAccountId(form.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }
    const result = await uploadPublicMedia(file, accountId);

    console.log(`[Media Upload] [${accountId}] Hosted ${result.path} (${result.size} bytes)`);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error.message || "Upload failed";
    console.error("[Media Upload]", message);

    // Configuration and validation problems are the caller's to fix.
    const status = /not configured|Unsupported file type|limit is|No file|Unknown upload path|Upload not found|only accepts JPEG/i.test(message) ? 400 : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
