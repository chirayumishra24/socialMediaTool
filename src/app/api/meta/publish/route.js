import { NextResponse } from "next/server";
import { publishToMultiplePlatforms, validatePublishPayload } from "@/lib/meta/publisher";
import { parseAccountId } from "@/lib/accounts";
import { requireSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // IG publishing status polling can take some time

/**
 * POST /api/meta/publish — Publish content immediately to Instagram and/or Facebook Page.
 * Body: { caption: string, platforms: string[], mediaUrl?: string }
 */
export async function POST(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    const { caption, platforms, mediaUrl, accountId } = await req.json().catch(() => ({}));
    const acctId = parseAccountId(accountId);
    if (!acctId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }

    const invalid = validatePublishPayload({ caption, platforms, mediaUrl });
    if (invalid) {
      return NextResponse.json({ ok: false, error: invalid }, { status: 400 });
    }

    const response = await publishToMultiplePlatforms({
      caption,
      platforms,
      mediaUrl,
      accountId: acctId,
    });

    if (response.errors?.length === platforms.length) {
      return NextResponse.json(
        {
          ok: false,
          error: "All platform publishing attempts failed",
          errors: response.errors,
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: "Publishing complete",
      ...response,
    });
  } catch (error) {
    const message = error.message || "Failed to publish content";
    console.error("[Meta Publish API]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
