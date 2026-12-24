import { NextResponse } from "next/server";
import { getUsers, getUserByEmail, saveUser, deleteUser, isProtectedAdmin } from "@/lib/db";
import { toPublicUser, isSuperAdmin } from "@/lib/auth/core";
import { requireSession } from "@/lib/auth/session";
import { REPORT_BRANCHES, cleanReportBranches } from "@/lib/report-access";
import { listReportBrands } from "@/lib/meta/target-report-data";

export const dynamic = "force-dynamic";

/**
 * The caller must hold a super admin session AND still be a super admin in the user
 * store — the cookie's claim alone could be up to 12h stale.
 */
async function requireAdmin(req) {
  const auth = requireSession(req, { admin: true });
  if (auth.response) return auth;

  const me = await getUserByEmail(auth.session.sub);
  if (!isSuperAdmin(me)) {
    return { response: NextResponse.json({ ok: false, error: "Super Admin access required" }, { status: 403 }) };
  }
  return { session: auth.session };
}

/** Branches that can be ticked under "Report access": the sheet's and every account's. */
async function reportBrands() {
  try {
    return (await listReportBrands()).map(({ brandKey, label }) => ({ brandKey, label }));
  } catch (error) {
    console.error("Admin Users: report branches failed, using the fixed list:", error);
    return REPORT_BRANCHES;
  }
}

export async function GET(req) {
  try {
    const auth = await requireAdmin(req);
    if (auth.response) return auth.response;

    const [all, brands] = await Promise.all([getUsers(), reportBrands()]);
    const users = all.map((u) => ({ ...toPublicUser(u), protected: isProtectedAdmin(u.email) }));
    return NextResponse.json({ ok: true, users, reportBrands: brands });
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
    const { email, password, name, roles, isAdmin: makeAdmin, allowedAccounts, reportBranches, kraTargets } = body;

    if (!email || typeof email !== "string" || !roles) {
      return NextResponse.json({ ok: false, error: "Missing required fields" }, { status: 400 });
    }

    const normalizedEmail = email.toLowerCase().trim();
    if (!normalizedEmail) {
      return NextResponse.json({ ok: false, error: "Email is required" }, { status: 400 });
    }

    const normalizedRoles = Array.isArray(roles) ? [...roles] : [roles];
    const effectiveAdmin = Boolean(makeAdmin || normalizedRoles.includes("superadmin") || normalizedRoles.includes("admin"));
    if (effectiveAdmin && !normalizedRoles.includes("superadmin")) {
      normalizedRoles.push("superadmin");
    }
    if (isProtectedAdmin(normalizedEmail) && !effectiveAdmin) {
      return NextResponse.json(
        { ok: false, error: "This is a protected Super Admin account and must remain Super Admin." },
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
      roles: normalizedRoles,
      isAdmin: effectiveAdmin,
    };
    if (allowedAccounts !== undefined) {
      update.allowedAccounts = Array.isArray(allowedAccounts)
        ? allowedAccounts.map((a) => String(a).trim()).filter(Boolean)
        : [];
    }
    if (reportBranches !== undefined) {
      update.reportBranches = cleanReportBranches(reportBranches, (await reportBrands()).map((b) => b.brandKey));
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
