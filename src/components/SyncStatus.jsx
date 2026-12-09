"use client";

import { Cloud, CloudOff, Loader2, AlertTriangle } from "lucide-react";
import { useWorkflowSync, useWorkflowSyncStatus, syncWorkflow } from "@/lib/workflow-sync";

const LABEL = {
  idle: "Connecting…",
  syncing: "Syncing…",
  synced: "Shared with team",
  "local-only": "This device only",
  error: "Not synced",
};

const STYLE = {
  idle: "text-slate-500 bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400",
  syncing: "text-slate-500 bg-slate-50 border-slate-200 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-400",
  synced: "text-emerald-700 bg-emerald-50 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-900/60 dark:text-emerald-300",
  "local-only": "text-amber-700 bg-amber-50 border-amber-200 dark:bg-amber-950/40 dark:border-amber-900/60 dark:text-amber-300",
  error: "text-rose-700 bg-rose-50 border-rose-200 dark:bg-rose-950/40 dark:border-rose-900/60 dark:text-rose-300",
};

/**
 * Runs the shared-workflow sync for the active account and says whether the
 * team can see this browser's work. Render once, in the signed-in app shell.
 */
export default function SyncStatus({ account }) {
  useWorkflowSync(account);
  const status = useWorkflowSyncStatus(account.id);

  const Icon = status.state === "syncing" || status.state === "idle"
    ? Loader2
    : status.state === "synced" ? Cloud
    : status.state === "local-only" ? CloudOff
    : AlertTriangle;

  const detail = [
    status.state === "synced" && status.lastSyncedAt && `Research, scripts, approvals, audits and strategies for ${account.name} are shared. Last synced ${new Date(status.lastSyncedAt).toLocaleTimeString()}.`,
    status.state === "local-only" && `${status.error} Teammates can't see this browser's work.`,
    status.state === "error" && `${status.error}. Your changes are kept here and will be sent on the next sync. Click to retry.`,
    status.pending > 0 && `${status.pending} change${status.pending === 1 ? "" : "s"} waiting to send.`,
    status.rejected?.length > 0 && `Not shared: ${status.rejected.join("; ")}`,
  ].filter(Boolean).join(" ");

  return (
    <button
      type="button"
      onClick={() => syncWorkflow(account)}
      title={detail || LABEL[status.state]}
      aria-label={`Workflow sync: ${LABEL[status.state]}. ${detail}`}
      className={`hidden md:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition-colors ${STYLE[status.state]}`}
    >
      <Icon className={`w-3.5 h-3.5 ${status.state === "syncing" || status.state === "idle" ? "animate-spin" : ""}`} />
      <span>{LABEL[status.state]}</span>
      {status.pending > 0 && status.state !== "synced" && (
        <span className="px-1.5 rounded-md bg-white/70 dark:bg-black/20 text-[10px]">{status.pending}</span>
      )}
    </button>
  );
}
