/** Table cells shared by the target tables and the podcasts, so both read the same way. */
import { STATUS_CELL, STATUS_WORD, show, signed } from "@/components/report-status";
import { formatTarget } from "@/lib/target-report-view";

export const STATUS_TEXT = { achieved: "text-emerald-700", "on-track": "text-amber-700", behind: "text-rose-700" };

// Cells draw their own right and bottom lines: shared (collapsed) borders would
// scroll away from under the fixed heading rows.
export const LINE = "border-b border-slate-300";
export const THIN = "border-r";
export const THICK = "border-r-2 border-r-slate-700";

/** The number achieved; why one is missing stays in the data notes. */
export function Achieved({ cell }) {
  return cell.value == null ? <span className="text-xs font-normal text-slate-600">Not available</span> : <span className="whitespace-nowrap">{show(cell.value)}</span>;
}

export function Difference({ cell }) {
  if (cell.difference == null) return null;
  return <span className={`whitespace-nowrap ${STATUS_TEXT[cell.progress.status] || ""}`}>{signed(cell.difference)}</span>;
}

/** "1 of 3 met" for each period that has targets to check. */
export function MetCounts({ met, className }) {
  const periods = [["Weekly", met.weekly], ["Monthly", met.monthly]].filter(([, m]) => m);
  if (!periods.length) return null;
  return (
    <dl className={`text-xs font-normal text-slate-700 ${className}`}>
      {periods.map(([title, m]) => (
        <div key={title}>
          <dt>{title}</dt>
          <dd className="font-bold text-slate-900">{m.met} of {m.of} met</dd>
        </div>
      ))}
    </dl>
  );
}

/** Said once for a block instead of "Not available" in every cell. */
export function NoNumbers({ reason }) {
  return (
    <>
      <span className="block font-semibold text-slate-800">No numbers for these dates</span>
      {reason && <span className="block text-xs text-slate-600">{reason}</span>}
    </>
  );
}

/** Target, Achieved, Difference and Target vs Actual for one period. */
export function PeriodCells({ cell, target, slim, missing, rowSpan, first }) {
  const base = `${LINE} px-1.5 text-right tabular-nums ${slim ? "py-1.5" : "py-2.5"}`;
  const status = cell.progress.status;
  return (
    <>
      <td className={`${base} ${THIN}`}>{formatTarget(target)}</td>
      {missing && first && (
        <td colSpan={3} rowSpan={rowSpan} className={`${LINE} ${THICK} bg-slate-50 px-3 py-2 text-center align-middle`}>
          <NoNumbers reason={cell.notes?.[0]} />
        </td>
      )}
      {!missing && (
        <>
          <td className={`${base} ${THIN} text-slate-900 ${slim ? "font-semibold" : "font-bold 2xl:text-base"}`}><Achieved cell={cell} /></td>
          <td className={`${base} ${THIN} font-semibold`}><Difference cell={cell} /></td>
          <td className={`${LINE} ${THICK} px-1 text-center text-xs font-bold ${STATUS_CELL[status] || ""}`}>{STATUS_WORD[status]}</td>
        </>
      )}
    </>
  );
}

export const COMPACT_NUMBER = "border-l border-t border-slate-300 px-2 py-2 text-right align-top tabular-nums";

/** One period of one metric in the small table. */
export function CompactCell({ cell, target, noNumbers }) {
  const status = cell.progress.status;
  return (
    <td className={COMPACT_NUMBER}>
      {!noNumbers && <span className="block font-bold text-slate-900"><Achieved cell={cell} /></span>}
      {target && <span className="block text-xs text-slate-600">Target {formatTarget(target)}</span>}
      {STATUS_WORD[status] && (
        <span className={`mt-1 inline-block rounded px-1.5 py-0.5 text-xs font-bold ${STATUS_CELL[status]}`}>
          {STATUS_WORD[status]} {signed(cell.difference)}
        </span>
      )}
    </td>
  );
}
