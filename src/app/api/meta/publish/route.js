import { NextResponse } from "next/server";
import { publishToMultiplePlatforms } from "@/lib/meta/publisher";
import { validatePublishPayload, publishOutcome, describeErrors } from "@/lib/meta/publish-rules";
import { resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";
export const maxDuration = 300; // Reels transcode for minutes before they can be published

/**
 * POST /api/meta/publish — Publish content immediately to Instagram and/or Facebook Page.
 * Body: { caption: string, platforms: string[], mediaUrl?: string }
 */
export async function POST(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    const { caption, platforms, mediaUrl, mediaUrls, mediaType, accountId } = await req.json().catch(() => ({}));
    const acctId = await resolveServerAccountId(accountId);
    if (!acctId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }

    const invalid = validatePublishPayload({ caption, platforms, mediaUrl, mediaUrls, mediaType });
    if (invalid) {
      return NextResponse.json({ ok: false, error: invalid }, { status: 400 });
    }

    const response = await publishToMultiplePlatforms({
      caption,
      platforms,
      mediaUrl,
      mediaUrls,
      mediaType,
      accountId: acctId,
    });
    const outcome = publishOutcome(response.results, response.errors);

    if (outcome === "failed") {
      // 502: Meta refused; the request itself was valid.
      return NextResponse.json(
        { ok: false, outcome, error: `Nothing was published. ${describeErrors(response.errors)}`, ...response },
        { status: 502 }
      );
    }

    // "partial" is still ok: true — some platforms have the post, so the client
    // must not offer a blind retry. It shows `errors` for the ones that failed.
    return NextResponse.json({ ok: true, outcome, ...response });
  } catch (error) {
    const message = error.message || "Failed to publish content";
    console.error("[Meta Publish API]", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
