"use client";

import React from "react";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { getPresetWeek, getWeekBoundsForDate, shiftWeekBounds } from "@/lib/week-filter";

/**
 * Reusable calendar week picker for Analytics views.
 * Selecting any calendar day snaps to its Monday-Sunday week (`{ startDate, endDate, label }`)
 * or `null` for the default rolling 28-day window.
 */
export default function WeekCalendarFilter({
  selectedWeek = null,
  onChange,
  accent = "indigo",
  defaultLabel = "28d Default",
}) {
  const isActive = Boolean(selectedWeek?.startDate && selectedWeek?.endDate);
  const thisWeek = getPresetWeek("this");
  const lastWeek = getPresetWeek("last");

  const activePillClass =
    accent === "red"
      ? "bg-red-600 text-white shadow-sm"
      : accent === "pink"
      ? "bg-pink-600 text-white shadow-sm"
      : "bg-indigo-600 text-white shadow-sm";

  const inactivePillClass =
    "text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800";

  const handleDateChange = (e) => {
    const val = e.target.value;
    if (!val) {
      onChange?.(null);
      return;
    }
    const bounds = getWeekBoundsForDate(val);
    if (bounds) onChange?.(bounds);
  };

  const handleStep = (delta) => {
    if (!isActive) {
      const base = getPresetWeek("this");
      if (!base) return;
      onChange?.(delta < 0 ? shiftWeekBounds(base.startDate, delta) : base);
      return;
    }
    const shifted = shiftWeekBounds(selectedWeek.startDate, delta);
    if (shifted) onChange?.(shifted);
  };

  const isThisWeekSelected =
    isActive && thisWeek && selectedWeek.startDate === thisWeek.startDate;
  const isLastWeekSelected =
    isActive && lastWeek && selectedWeek.startDate === lastWeek.startDate;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 rounded-2xl px-4 py-2.5 shadow-sm flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-[11px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
          <CalendarDays className="w-4 h-4 text-slate-400" />
          Week Filter
        </span>

        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800/80">
          <button
            type="button"
            onClick={() => onChange?.(null)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
              !isActive ? activePillClass : inactivePillClass
            }`}
          >
            {defaultLabel}
          </button>
          <button
            type="button"
            onClick={() => thisWeek && onChange?.(thisWeek)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
              isThisWeekSelected ? activePillClass : inactivePillClass
            }`}
          >
            This Week
          </button>
          <button
            type="button"
            onClick={() => lastWeek && onChange?.(lastWeek)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
              isLastWeekSelected ? activePillClass : inactivePillClass
            }`}
          >
            Last Week
          </button>
        </div>

        <div className="inline-flex items-center gap-1 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl px-1.5 py-1">
          <button
            type="button"
            onClick={() => handleStep(-1)}
            title="Previous week"
            aria-label="Previous week"
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-slate-700 transition-all cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>

          <input
            type="date"
            aria-label="Pick any date to select its calendar week"
            value={selectedWeek?.startDate || ""}
            onChange={handleDateChange}
            className="bg-transparent text-xs font-bold text-slate-700 dark:text-slate-200 focus:outline-none px-1 cursor-pointer"
          />

          <button
            type="button"
            onClick={() => handleStep(1)}
            title="Next week"
            aria-label="Next week"
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-white dark:hover:bg-slate-700 transition-all cursor-pointer"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {isActive ? (
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200">
            <span>{selectedWeek.label}</span>
            <span className="text-[10px] font-medium text-slate-400">
              ({selectedWeek.startDate} → {selectedWeek.endDate})
            </span>
          </span>
          <button
            type="button"
            onClick={() => onChange?.(null)}
            title="Reset to 28-day view"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl border border-slate-200 dark:border-slate-700 text-[11px] font-bold text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 transition-all cursor-pointer"
          >
            <X className="w-3 h-3" /> Clear
          </button>
        </div>
      ) : (
        <span className="text-[11px] font-medium text-slate-400">
          Pick any day on the calendar to inspect that Mon–Sun week
        </span>
      )}
    </div>
  );
}
