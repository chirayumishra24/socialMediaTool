"use client";

import { CheckCircle2, AlertTriangle, XCircle, MinusCircle, X } from "lucide-react";

const STATUS_STYLES = {
  pass: { Icon: CheckCircle2, icon: "text-emerald-600", label: "OK" },
  warn: { Icon: AlertTriangle, icon: "text-amber-500", label: "Warning" },
  fail: { Icon: XCircle, icon: "text-rose-600", label: "Problem" },
  skip: { Icon: MinusCircle, icon: "text-slate-400", label: "Skipped" },
};

const OVERALL = {
  pass: { text: "Everything is working", className: "bg-emerald-50 text-emerald-800 border-emerald-200" },
  warn: { text: "Working, with warnings", className: "bg-amber-50 text-amber-800 border-amber-200" },
  fail: { text: "Problems found", className: "bg-rose-50 text-rose-800 border-rose-200" },
};

/** Result list for GET /api/admin/accounts/health. */
export default function ConnectionReport({ report, onClose }) {
  const overall = OVERALL[report.overall] || OVERALL.warn;
  return (
    <div className="border-t border-slate-100 px-4 pb-4 pt-3 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className={`px-2.5 py-1 rounded-lg border text-[11px] font-black ${overall.className}`}>{overall.text}</span>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-slate-400 font-medium">
            Checked {new Date(report.checkedAt).toLocaleString()}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            aria-label="Close connection report"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <ul className="space-y-1.5">
        {report.checks.map((check) => {
          const style = STATUS_STYLES[check.status] || STATUS_STYLES.skip;
          const { Icon } = style;
          return (
            <li key={check.id} className="flex items-start gap-2 rounded-xl bg-white border border-slate-100 p-2.5">
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${style.icon}`} aria-label={style.label} />
              <div className="min-w-0 text-xs">
                <p className="font-bold text-slate-800">{check.label}</p>
                <p className="text-slate-600">{check.detail}</p>
                {check.fix && check.status !== "pass" ? (
                  <p className="mt-0.5 text-slate-500">
                    <span className="font-bold text-slate-700">Fix: </span>
                    {check.fix}
                  </p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
