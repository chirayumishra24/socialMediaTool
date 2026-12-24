"use client";

import { ArrowLeft, Loader2 } from "lucide-react";
import Login from "@/components/Login";
import NoReport from "@/components/NoReport";
import ReportShares from "@/components/ReportShares";
import { ToastProvider } from "@/components/ui/Toast";
import { AuthProvider, useAuth } from "@/lib/AuthContext";
import { isReportAdmin } from "@/lib/report-access";

// Its own page, not the Admin tab: report admins needn't be Super Admins of the tool.
function SharesPage() {
  const { user, loading, logout } = useAuth();
  if (loading) {
    return (
      <div className="grid flex-1 place-items-center text-slate-500">
        <Loader2 className="size-6 animate-spin" aria-label="Loading" />
      </div>
    );
  }
  if (!user) return <Login />;
  if (!isReportAdmin(user)) {
    return <NoReport email={user.email} logout={logout} text="Only report admins can make shared report links." />;
  }

  // The root layout doesn't scroll, so this page does.
  return (
    <main className="flex-1 overflow-y-auto">
      <header className="bg-[#0F2942] text-white">
        <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8">
          <a href="/report" className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-slate-200 hover:text-white">
            <ArrowLeft className="size-4" /> Weekly target report
          </a>
          <h1 className="text-2xl font-bold">Shared report links</h1>
        </div>
      </header>
      <div className="mx-auto max-w-5xl px-4 py-6 sm:px-8">
        <ReportShares />
      </div>
    </main>
  );
}

export default function AdminReportsPage() {
  return (
    <AuthProvider>
      <ToastProvider>
        <SharesPage />
      </ToastProvider>
    </AuthProvider>
  );
}
