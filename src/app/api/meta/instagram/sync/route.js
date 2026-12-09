import { NextResponse } from "next/server";
import { getInstagramSyncStatus, syncInstagramPost } from "@/lib/meta/instagram";
import { resolveServerAccountId } from "@/lib/meta/account-store";

export const dynamic = "force-dynamic";

export async function POST(req) {
  let accountId = null;
  try {
    const { publishedUrl = "", postId = "", accountId: rawAccountId } = await req.json().catch(() => ({}));
    accountId = await resolveServerAccountId(rawAccountId);
    if (!accountId) {
      return NextResponse.json({ ok: false, error: "A valid accountId is required" }, { status: 400 });
    }

    if (!String(publishedUrl).trim() && !String(postId).trim()) {
      const config = await getInstagramSyncStatus(accountId);
      return NextResponse.json(
        { ok: false, error: "Missing publishedUrl or postId", config },
        { status: 400 }
      );
    }

    const result = await syncInstagramPost({
      publishedUrl: String(publishedUrl).trim(),
      postId: String(postId).trim(),
      accountId,
    });

    const config = await getInstagramSyncStatus(accountId);
    return NextResponse.json({
      ok: true,
      ...result,
      config,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Instagram sync failed";
    const status = /Missing Meta configuration|Provide an Instagram post URL|requires an instagram\.com/i.test(message)
      ? 400
      : /not found/i.test(message)
        ? 404
        : 500;

    const config = accountId
      ? await getInstagramSyncStatus(accountId).catch(() => ({ ready: false }))
      : { ready: false };
    return NextResponse.json(
      {
        error: message,
        config,
      },
      { status }
    );
  }
}
