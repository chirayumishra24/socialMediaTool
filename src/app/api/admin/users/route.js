import { NextResponse } from "next/server";
import { getUsers, getUserByEmail, saveUser, deleteUser, isProtectedAdmin } from "@/lib/db";
import { toPublicUser } from "@/lib/auth/core";
import { requireSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

/**
 * The caller must hold an admin session AND still be an admin in the user
 * store — the cookie's claim alone could be up to 12h stale.
 */
async function requireAdmin(req) {
  const auth = requireSession(req, { admin: true });
  if (auth.response) return auth;

  const me = await getUserByEmail(auth.session.sub);
  if (!me?.isAdmin) {
    return { response: NextResponse.json({ ok: false, error: "Admin access required" }, { status: 403 }) };
  }
  return { session: auth.session };
}

export async function GET(req) {
  try {
    const auth = await requireAdmin(req);
    if (auth.response) return auth.response;

    const users = (await getUsers()).map((u) => ({ ...toPublicUser(u), protected: isProtectedAdmin(u.email) }));
    return NextResponse.json({ ok: true, users });
  } catch (error) {
    console.error("Admin Users GET error:", error);
    return NextResponse.json({ ok: false, error: "Internal server error" }, { status: 500 });
  }
}

/**
 * Create or update a user. `password` is required for a new user and optional
 * on update — omitted, the existing password is kept.
 */
export async function POST(req) {
  try {
    const auth = await requireAdmin(req);
    if (auth.response) return auth.response;

    const body = await req.json().catch(() => ({}));
    const { email, password, name, roles, isAdmin: makeAdmin, allowedAccounts, kraTargets } = body;

    if (!email || typeof email !== "string" || !roles) {
      return NextResponse.json({ ok: false, error: "Missing required fields" }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();
    if (isProtectedAdmin(normalizedEmail) && !makeAdmin) {
      return NextResponse.json(
        { ok: false, error: "This is a protected administrator account and must stay an admin." },
        { status: 400 }
      );
    }
    const existing = await getUserByEmail(normalizedEmail);
    if (!existing && !password) {
      return NextResponse.json({ ok: false, error: "Password is required for a new user" }, { status: 400 });
    }

    const update = {
      email: normalizedEmail,
      name: name || existing?.name || normalizedEmail.split("@")[0],
      roles: Array.isArray(roles) ? roles : [roles],
      isAdmin: !!makeAdmin,
    };
    if (allowedAccounts !== undefined) {
      update.allowedAccounts = Array.isArray(allowedAccounts)
        ? allowedAccounts.map((a) => String(a).trim()).filter(Boolean)
        : [];
    }
    if (kraTargets !== undefined) {
      update.kraTargets = kraTargets && typeof kraTargets === "object" ? kraTargets : null;
    }
    if (password) update.password = password;

    const saved = await saveUser(update);
    return NextResponse.json({ ok: true, user: toPublicUser(saved) });
  } catch (error) {
    console.error("Admin Users POST error:", error);
    return NextResponse.json({ ok: false, error: "Internal server error" }, { status: 500 });
  }
}

export async function DELETE(req) {
  try {
    const auth = await requireAdmin(req);
    if (auth.response) return auth.response;

    const email = new URL(req.url).searchParams.get("email");
    if (!email) {
      return NextResponse.json({ ok: false, error: "Email is required" }, { status: 400 });
    }
    if (email.toLowerCase().trim() === auth.session.sub.toLowerCase()) {
      return NextResponse.json({ ok: false, error: "You cannot delete your own account" }, { status: 400 });
    }

    try {
      await deleteUser(email);
    } catch (err) {
      if (/system administrator/i.test(err.message)) {
        return NextResponse.json({ ok: false, error: err.message }, { status: 400 });
      }
      throw err;
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Admin Users DELETE error:", error);
    return NextResponse.json({ ok: false, error: "Internal server error" }, { status: 500 });
  }
}
