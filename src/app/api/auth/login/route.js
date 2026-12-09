import { NextResponse } from "next/server";
import { authenticate, getLoginLockMs, recordLoginFailure, clearLoginFailures } from "@/lib/db";
import { setSessionCookie } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/** First hop in x-forwarded-for (set by Vercel); null when unknown, e.g. local dev. */
function clientIp(req) {
  const forwarded = req.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0].trim() || req.headers.get("x-real-ip") || null;
}

export async function POST(req) {
  try {
    const { email, password } = await req.json().catch(() => ({}));

    if (!email || !password || typeof email !== "string") {
      return NextResponse.json(
        { ok: false, error: "Email and password are required" },
        { status: 400 }
      );
    }

    const ip = clientIp(req);
    const lockMs = await getLoginLockMs(email, ip);
    if (lockMs > 0) {
      const minutes = Math.ceil(lockMs / 60000);
      return NextResponse.json(
        { ok: false, error: `Too many failed sign-in attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` },
        { status: 429, headers: { "Retry-After": String(Math.ceil(lockMs / 1000)) } }
      );
    }

    const user = await authenticate(email, password);
    if (!user) {
      await recordLoginFailure(email, ip);
      return NextResponse.json(
        { ok: false, error: "Invalid email or password" },
        { status: 401 }
      );
    }

    await clearLoginFailures(email);
    return setSessionCookie(NextResponse.json({ ok: true, user }), user);
  } catch (error) {
    console.error("Login API error:", error);
    return NextResponse.json(
      { ok: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
