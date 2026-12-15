"use client";

import { useCallback, useEffect, useState } from "react";
import { Copy, ExternalLink, Link2, Loader2, Trash2 } from "lucide-react";
import { useToast } from "@/components/ui/Toast";
import { SHARE_EXPIRY_DAYS, isShareExpired } from "@/lib/report-share-core";
import { formatDay } from "@/lib/week-filter";

const PLATFORMS = [
  { id: "instagram", label: "Instagram" },
  { id: "youtube", label: "YouTube" },
];
const CARD = "bg-white border border-slate-100 rounded-3xl p-6 shadow-sm space-y-5";
const LABEL = "block text-xs font-bold text-slate-700";
const FIELD = "w-full min-h-11 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900";
const ACTION = "inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-xs font-bold cursor-pointer";

const shareUrl = (token) => `${window.location.origin}/report/shared/${token}`;

async function api(path, options) {
  const res = await fetch(`/api/admin/report-shares${path}`, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data;
}

function Choices({ legend, options, selected, onChange }) {
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  return (
    <fieldset>
      <legend className={`${LABEL} mb-2`}>{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label key={o.id} className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50">
            <input type="checkbox" checked={selected.includes(o.id)} onChange={() => toggle(o.id)} className="size-4 accent-[#0F2942]" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Admin: make and turn off public links to the weekly target report. */
export default function ReportShares() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [name, setName] = useState("");
  const [brandKeys, setBrandKeys] = useState([]);
  const [platforms, setPlatforms] = useState(PLATFORMS.map((p) => p.id));
  const [expiry, setExpiry] = useState("30");
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(null);

  const load = useCallback(
    () =>
      api("")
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

  const copy = async (token) => {
    try {
      await navigator.clipboard.writeText(shareUrl(token));
      toast.success("Link copied", "Anyone with this link can open the report.");
    } catch {
      toast.error("Couldn't copy", "Use Open, then copy the address from the browser.");
    }
  };

  const create = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { share } = await api("", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, brandKeys, platforms, expiresInDays: expiry ? Number(expiry) : null }),
      });
      setData((prev) => ({ ...prev, shares: [share, ...prev.shares] }));
      setName("");
      setBrandKeys([]);
      await copy(share.token);
    } catch (err) {
      toast.error("Link not created", err.message);
    } finally {
      setSaving(false);
    }
  };

  const turnOff = async (token) => {
    try {
      await api(`?token=${encodeURIComponent(token)}`, { method: "DELETE" });
      setData((prev) => ({ ...prev, shares: prev.shares.filter((s) => s.token !== token) }));
      toast.success("Link turned off", "It no longer opens the report.");
    } catch (err) {
      toast.error("Link still on", err.message);
    } finally {
      setConfirming(null);
    }
  };

  if (loadError) {
    return (
      <div className={CARD}>
        <p role="alert" className="text-sm text-rose-700">{loadError}</p>
        <button type="button" onClick={load} className={`${ACTION} text-slate-700 hover:bg-slate-50`}>Try again</button>
      </div>
    );
  }
  if (!data) {
    return (
      <p className={`${CARD} text-sm text-slate-600`}>
        <Loader2 className="inline size-4 animate-spin" /> Loading share links…
      </p>
    );
  }

  const brandLabel = (key) => data.brands.find((b) => b.brandKey === key)?.label || key;
  const ready = brandKeys.length > 0 && platforms.length > 0;

  return (
    <div className="space-y-6">
      <form onSubmit={create} className={CARD}>
        <div>
          <h2 className="text-lg font-black text-[#0F2942] tracking-tight">Share the weekly target report</h2>
          <p className="mt-1 text-sm text-slate-600">
            Anyone with the link can see the branches and platforms you pick, without signing in. It opens on the latest complete week, and they can look back over the last four.
          </p>
        </div>
        <Choices legend="Branches" options={data.brands.map((b) => ({ id: b.brandKey, label: b.label }))} selected={brandKeys} onChange={setBrandKeys} />
        <Choices legend="Platforms" options={PLATFORMS} selected={platforms} onChange={setPlatforms} />
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="space-y-2">
            <span className={LABEL}>Who is it for? (optional, only shown here)</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="CCIS principal" className={FIELD} />
          </label>
          <label className="space-y-2">
            <span className={LABEL}>Link works for</span>
            <select value={expiry} onChange={(e) => setExpiry(e.target.value)} className={FIELD}>
              {SHARE_EXPIRY_DAYS.map((d) => <option key={d} value={d}>{d} days</option>)}
              <option value="">Until I turn it off</option>
            </select>
          </label>
        </div>
        <button
          type="submit"
          disabled={!ready || saving}
          className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#0F2942] px-5 text-sm font-bold text-white hover:bg-[#173a5c] disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer"
        >
          {saving ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
          Create and copy link
        </button>
      </form>

      <section className={CARD}>
        <h2 className="text-lg font-black text-[#0F2942] tracking-tight">Share links</h2>
        {data.shares.length === 0 ? (
          <p className="text-sm text-slate-600">No links yet.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {data.shares.map((s) => {
              const expired = isShareExpired(s);
              const title = s.name || s.brandKeys.map(brandLabel).join(", ");
              return (
                <li key={s.token} className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0 last:pb-0">
                  <div className="min-w-0 text-sm">
                    <p className="font-bold text-slate-900">{title}</p>
                    <p className="text-slate-700">
                      {s.brandKeys.map(brandLabel).join(", ")} · {s.platforms.map((p) => PLATFORMS.find((x) => x.id === p)?.label).join(" and ")}
                    </p>
                    <p className={expired ? "font-semibold text-rose-700" : "text-slate-600"}>
                      {expired ? "Expired" : s.expiresAt ? `Works until ${formatDay(s.expiresAt.slice(0, 10))}` : "Works until turned off"}
                      {`, created ${formatDay(s.createdAt.slice(0, 10))} by ${s.createdBy}`}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!expired && (
                      <>
                        <button type="button" onClick={() => copy(s.token)} className={`${ACTION} text-slate-700 hover:bg-slate-50`}>
                          <Copy className="size-4" /> Copy
                        </button>
                        <a href={`/report/shared/${s.token}`} target="_blank" rel="noopener noreferrer" className={`${ACTION} text-slate-700 hover:bg-slate-50`}>
                          <ExternalLink className="size-4" /> Open
                        </a>
                      </>
                    )}
                    {confirming === s.token ? (
                      <>
                        <button type="button" onClick={() => turnOff(s.token)} className={`${ACTION} border-rose-700 bg-rose-700 text-white hover:bg-rose-800`}>
                          {expired ? "Delete for good" : "Turn off for good"}
                        </button>
                        <button type="button" onClick={() => setConfirming(null)} className={`${ACTION} text-slate-700 hover:bg-slate-50`}>Keep</button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setConfirming(s.token)} className={`${ACTION} text-rose-700 hover:bg-rose-50`}>
                        <Trash2 className="size-4" /> {expired ? "Delete" : "Turn off"}
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
