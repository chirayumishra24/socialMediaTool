"use client";

/** Shown on the report pages to a signed-in user without access to them. */
export default function NoReport({ email, logout, text = "No report has been given to you yet. Ask an admin to give you access." }) {
  return (
    <main className="grid flex-1 place-items-center overflow-y-auto p-6">
      <div className="max-w-md space-y-4 text-center">
        <h1 className="text-xl font-bold text-slate-900">{text}</h1>
        <p className="text-sm text-slate-700">You are signed in as {email}.</p>
        <button
          type="button"
          onClick={logout}
          className="inline-flex min-h-11 items-center rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50"
        >
          Sign out
        </button>
      </div>
    </main>
  );
}
