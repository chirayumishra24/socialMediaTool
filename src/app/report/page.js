"use client";

import { ExternalLink, Loader2, Share2, Target } from "lucide-react";
import Login from "@/components/Login";
import TargetReport from "@/components/TargetReport";
import { AuthProvider, useAuth } from "@/lib/AuthContext";
import NoReport from "@/components/NoReport";
import { canOpenReport, canSetTargets, isReportAdmin } from "@/lib/report-access";

const LINK =
  "inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50";

function ReportPage() {
  const { user, loading, logout } = useAuth();
  if (loading) {
    return (
      <div className="grid flex-1 place-items-center text-slate-500">
        <Loader2 className="size-6 animate-spin" aria-label="Loading" />
      </div>
    );
  }
  if (!user) return <Login />;
  if (!canOpenReport(user)) return <NoReport email={user.email} logout={logout} />;

  // The root layout doesn't scroll, so this page does.
  return (
    <main className="flex-1 overflow-y-auto">
      <header className="bg-[#0F2942] text-white">
        <div className="mx-auto max-w-[110rem] px-4 py-6 sm:px-8">
          <h1 className="text-2xl font-bold">Weekly target report</h1>
          <p className="mt-1 text-sm text-slate-200">Instagram and YouTube results against their targets, week by week.</p>
        </div>
      </header>
      <div className="mx-auto max-w-[110rem] px-4 py-6 sm:px-8">
        <TargetReport
          endpoint="/api/targets/report"
          canRefresh
          canEditPodcasts={isReportAdmin(user)}
          renderActions={(report) => (
            <>
              {report?.sheetUrl && report.rows.length > 0 && (
                <a href={report.sheetUrl} target="_blank" rel="noopener noreferrer" className={LINK}>
                  <ExternalLink className="size-4" /> Open sheet
                </a>
              )}
              {canSetTargets(user) && (
                <a href="/admin/targets" className={LINK}>
                  <Target className="size-4" /> Set targets
                </a>
              )}
              {isReportAdmin(user) && (
                <a href="/admin/reports" className={LINK}>
                  <Share2 className="size-4" /> Share
                </a>
              )}
            </>
          )}
        />
      </div>
    </main>
  );
}

export default function Page() {
  return (
    <AuthProvider>
      <ReportPage />
    </AuthProvider>
  );
}
