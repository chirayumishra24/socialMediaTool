import { NextResponse } from "next/server";
import { isPublicApiRequest, decideApiAccess } from "@/lib/auth/core";
import { readSession } from "@/lib/auth/session";

/**
 * Every /api request needs a signed session unless it carries its own
 * credential (see isPublicApiRequest). Routes that write to live Meta accounts
 * or the user store also call requireSession() themselves — the Next.js docs
 * treat the proxy as a first line, not the only check.
 */
export function proxy(request) {
  const { pathname, searchParams } = request.nextUrl;
  if (isPublicApiRequest({ pathname, method: request.method, searchParams })) {
    return NextResponse.next();
  }

  let session;
  try {
    session = readSession(request);
  } catch (err) {
    return NextResponse.json({ ok: false, error: err.message }, { status: 503 });
  }

  const decision = decideApiAccess({ pathname, session });
  if (decision.allow) return NextResponse.next();
  return NextResponse.json({ ok: false, error: decision.error }, { status: decision.status });
}

export const config = {
  matcher: ["/api/:path*"],
};
