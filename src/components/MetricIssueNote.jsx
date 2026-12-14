"use client";

import { AlertTriangle } from "lucide-react";

/**
 * Explains why a measured metric is empty — Meta's reason plus the fix —
 * instead of leaving a bare "—". Renders nothing when there is no issue.
 * @param {{ issue: { message: string, fix?: string|null } | null }} props
 */
export default function MetricIssueNote({ issue }) {
  if (!issue?.message) return null;
  return (
    <div className="mt-2 flex items-start gap-1.5 text-[10px] leading-snug" role="note">
      <AlertTriangle className="w-3 h-3 mt-px shrink-0 text-rose-500" aria-hidden="true" />
      <p>
        <span className="font-bold text-rose-600 dark:text-rose-400">{issue.message}</span>
        {issue.fix ? (
          <span className="block font-medium text-slate-500 dark:text-slate-400 line-clamp-3" title={issue.fix}>
            {issue.fix}
          </span>
        ) : null}
      </p>
    </div>
  );
}
