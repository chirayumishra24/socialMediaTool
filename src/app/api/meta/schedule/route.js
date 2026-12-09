import { NextResponse } from "next/server";
import {
  schedulePost,
  getScheduledPosts,
  deleteScheduledPost,
  checkAndPublishPending,
} from "@/lib/meta/scheduler";
import { validatePublishPayload } from "@/lib/meta/publisher";
import { ensureAccountsLoaded, resolveServerAccountId } from "@/lib/meta/account-store";
import { requireSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/meta/schedule — Returns the list of scheduled posts.
 * Can also be triggered as a cron ping to check and publish pending posts via ?check=true query.
 */
export async function GET(req) {
  try {
    const { searchParams } = new URL(req.url);
    const runCheck = searchParams.get("check") === "true";
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));

    if (runCheck) {
      await ensureAccountsLoaded();
      // This publishes to live accounts, so it is gated the same way as the
      // cron route. The scheduled sweep proper lives at /api/cron/publish-due.
      const secret = process.env.CRON_SECRET;
      if (secret) {
        const presented =
          req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ||
          searchParams.get("secret") ||
          "";
        if (presented !== secret) {
          return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        }
      } else if (process.env.NODE_ENV === "production") {
        return NextResponse.json(
          { ok: false, error: "CRON_SECRET is not configured; refusing to publish unauthenticated." },
          { status: 503 }
        );
      }

      console.log("[Scheduler API] Running check for pending scheduled posts...");
      const sweep = await checkAndPublishPending();
      return NextResponse.json({
        ok: true,
        executedCount: sweep.executed.length,
        deferred: sweep.deferred.length,
        executed: sweep.executed.map(({ post, ...rest }) => rest),
      });
    }

    const auth = requireSession(req);
    if (auth.response) return auth.response;
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }

    const posts = await getScheduledPosts(accountId);
    return NextResponse.json({ ok: true, posts });
  } catch (error) {
    const message = error.message || "Failed to handle schedule request";
    console.error("[Scheduler API] GET error:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * POST /api/meta/schedule — Schedule a post for future publication.
 * Body: { caption: string, platforms: string[], mediaUrl?: string, scheduledAt: string, accountId?: string }
 *
 * The payload is validated with the same rules as /api/meta/publish, so
 * anything accepted here is publishable when its slot comes up.
 */
export async function POST(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    const { caption, platforms, mediaUrl, mediaUrls, mediaType, scheduledAt, accountId } = await req.json().catch(() => ({}));
    const acctId = await resolveServerAccountId(accountId);
    if (!acctId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }

    // Same rules /api/meta/publish enforces — a post that cannot be published
    // must not be accepted into the queue, where it would only fail later.
    const invalid = validatePublishPayload({ caption, platforms, mediaUrl, mediaUrls, mediaType });
    if (invalid) {
      return NextResponse.json({ ok: false, error: invalid }, { status: 400 });
    }

    if (!scheduledAt) {
      return NextResponse.json({ ok: false, error: "Scheduled date & time are required" }, { status: 400 });
    }

    const scheduledDate = new Date(scheduledAt);
    // Allow a 10-minute grace period for timezone differences and clock drift
    const graceCutoff = new Date(Date.now() - 10 * 60 * 1000);
    if (isNaN(scheduledDate.getTime()) || scheduledDate < graceCutoff) {
      return NextResponse.json(
        {
          ok: false,
          error: `Scheduled time must be in the future. Received: ${
            isNaN(scheduledDate.getTime()) ? scheduledAt : scheduledDate.toLocaleString()
          }`,
        },
        { status: 400 }
      );
    }

    const post = await schedulePost({
      caption,
      platforms,
      mediaUrl,
      mediaUrls,
      mediaType,
      scheduledAt,
      accountId: acctId,
    });

    return NextResponse.json({ ok: true, message: "Post scheduled successfully", post });
  } catch (error) {
    const message = error.message || "Failed to schedule post";
    console.error("[Scheduler API] POST error:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/meta/schedule — Cancel/remove a scheduled post.
 * Query: ?id=...
 */
export async function DELETE(req) {
  const auth = requireSession(req);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id") || "";
    const accountId = await resolveServerAccountId(searchParams.get("accountId"));
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }

    if (!id) {
      return NextResponse.json({ ok: false, error: "Scheduled post ID is required" }, { status: 400 });
    }

    await deleteScheduledPost(id, accountId);
    return NextResponse.json({ ok: true, message: "Scheduled post deleted" });
  } catch (error) {
    const message = error.message || "Failed to delete scheduled post";
    console.error("[Scheduler API] DELETE error:", message);
    // Not found / wrong account / mid-publish are answers, not server faults.
    const status = /not found/i.test(message) ? 404 : /does not belong|being published/i.test(message) ? 409 : 500;
    return NextResponse.json({ ok: false, error: message }, { status });
  }
}
