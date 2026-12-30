"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, Save } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { TARGET_PATTERN, formatTarget, metricLabel } from "@/lib/target-report-view";
import { formatDay } from "@/lib/week-filter";

const PLATFORM_LABELS = { instagram: "Instagram", youtube: "YouTube", podcast: "Podcasts" };
const BUTTON = "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50";

async function api(options) {
  const res = await fetch("/api/admin/report-targets", options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

/** Set targets for one week or month. An empty box means the usual target applies. */
export default function ReportTargets() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [chosen, setChosen] = useState(null);
  // What was typed and not saved yet, per period, so switching loses nothing.
  const [drafts, setDrafts] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      api()
        .then((d) => {
          setData(d);
          setLoadError("");
        })
        .catch((err) => setLoadError(err.message)),
    []
  );
  useEffect(() => {
    load();
  }, [load]);

  /** The texts that differ from what is saved for a period. */
  const changesOf = (p) => Object.fromEntries(Object.entries(drafts[p.id] || {}).filter(([id, text]) => text.trim() !== (p.set[id] || "")));
  const unsaved = (data?.periods || []).some((p) => Object.keys(changesOf(p)).length);
  useEffect(() => {
    if (!unsaved) return undefined;
    const warn = (e) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  if (loadError) {
    return (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-rose-800">{loadError}</p>
        <button type="button" onClick={load} className={BUTTON}>Try again</button>
      </div>
    );
  }
  if (!data) {
    return (
      <p className="flex items-center gap-2 text-sm text-slate-600">
        <Loader2 className="size-4 animate-spin" /> Loading the targets…
      </p>
    );
  }

  const period = data.periods.find((p) => p.id === chosen) || data.periods.find((p) => p.name === "Next week");
  const changes = changesOf(period);
  const count = Object.keys(changes).length;
  const blocks = [...new Set(data.rows.map((r) => `${r.brandKey}:${r.platform}`))].map((key) => data.rows.filter((r) => `${r.brandKey}:${r.platform}` === key));
  const type = (id, text) => setDrafts((prev) => ({ ...prev, [period.id]: { ...prev[period.id], [id]: text } }));

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      setData(await api({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: period.id, targets: changes }),
      }));
      setDrafts((prev) => ({ ...prev, [period.id]: {} }));
      toast.success("Targets saved", `${period.name}, ${period.label}`);
    } catch (err) {
      toast.error("Targets not saved", err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={save} className="space-y-6">
      <div className="flex flex-wrap gap-x-8 gap-y-4">
        {[["Week", "weekly"], ["Month", "monthly"]].map(([legend, kind]) => (
          <fieldset key={kind} disabled={saving}>
            <legend className="mb-2 text-sm font-semibold text-slate-700">{legend}</legend>
            <div className="flex flex-wrap gap-2">
              {data.periods.filter((p) => p.period === kind).map((p) => (
                <label key={p.id} className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 hover:bg-slate-50 has-checked:border-indigo-600 has-checked:bg-indigo-50 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-indigo-600">
                  <input type="radio" name="period" checked={p.id === period.id} onChange={() => setChosen(p.id)} className="sr-only" />
                  <span className="block font-semibold text-slate-900">{p.name}{Object.keys(changesOf(p)).length > 0 && " (not saved)"}</span>
                  <span className="block text-xs text-slate-700">{p.label}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>

      <div className="max-w-3xl space-y-1 text-sm text-slate-700">
        <p>
          A target here counts for {period.label} only. Leave a box empty to use the usual target. Branches that follow CCIS follow what you set for CCIS too, unless you give them their own. Podcasts have their own targets, at the end of the page.
        </p>
        {period.shownFrom && <p>The report shows these dates from {formatDay(period.shownFrom)}.</p>}
      </div>

      <div className="grid items-start gap-5 md:grid-cols-2">
        {blocks.map((rows) => (
          <section key={rows[0].id} className="overflow-hidden rounded-xl border border-slate-300 bg-white text-sm">
            <h2 className="bg-slate-50 p-3">
              <span className="block text-base font-bold text-slate-900">{rows[0].brandLabel}</span>
              <span className="block font-semibold text-slate-700">{PLATFORM_LABELS[rows[0].platform]}</span>
            </h2>
            <table className="w-full table-fixed">
              <thead className="bg-[#E4EBF3] text-left text-xs text-slate-900">
                <tr>
                  <th scope="col" className="px-3 py-2">Metric</th>
                  <th scope="col" className="w-[28%] px-3 py-2 text-right">Usual target</th>
                  <th scope="col" className="w-[34%] px-3 py-2 text-right">{period.name}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-t border-slate-200">
                    <th scope="row" className="px-3 py-2 text-left font-semibold text-slate-900">{metricLabel(row)}</th>
                    <td className="px-3 py-2 text-right tabular-nums text-slate-800">{formatTarget(period.usual[row.id]) || "None"}</td>
                    <td className="px-3 py-1.5">
                      <input
                        value={drafts[period.id]?.[row.id] ?? period.set[row.id] ?? ""}
                        onChange={(e) => type(row.id, e.target.value)}
                        disabled={saving}
                        maxLength={30}
                        pattern={TARGET_PATTERN}
                        title="A number like 800, 5k or 8000-10000"
                        autoComplete="off"
                        aria-label={`${rows[0].brandLabel} ${PLATFORM_LABELS[row.platform]} ${metricLabel(row)}, target for ${period.name.toLowerCase()}`}
                        className="min-h-11 w-full rounded-lg border border-slate-400 bg-white px-3 text-right text-base tabular-nums text-slate-900 invalid:border-rose-600 sm:text-sm"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ))}
      </div>

      <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-4 border-t border-slate-300 bg-white px-4 py-3 sm:-mx-8 sm:px-8">
        <button
          type="submit"
          disabled={!count || saving}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg bg-[#0F2942] px-5 text-sm font-bold text-white hover:bg-[#173a5c] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
          Save for {period.name.toLowerCase()}
        </button>
        <p className="text-sm text-slate-700" aria-live="polite">{count ? `${count} ${count === 1 ? "change" : "changes"} not saved` : "No changes"}</p>
      </div>
    </form>
  );
}
