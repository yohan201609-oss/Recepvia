"use client";
// Horario semanal con selectores de hora. Envía lo mismo que antes, un campo h{día} con "08:00-12:00, 14:00-18:00",
// así la Server Action y su validación no cambian.
import { useState } from "react";
import { Icon } from "@/components/icons";
import type { WeeklyHours } from "@/lib/api";
import { WEEKDAYS } from "@/lib/format";

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // lunes primero
type Range = { start: string; end: string };

const field =
  "rounded-md border border-stone-300 bg-white px-2 py-1 text-sm tabular-nums text-stone-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15";

export function HoursEditor({ hours }: { hours: WeeklyHours }) {
  const [week, setWeek] = useState<Record<number, Range[]>>(() =>
    Object.fromEntries(
      WEEK_ORDER.map((wd) => [
        wd,
        hours
          .filter((h) => h.weekday === wd)
          .sort((a, b) => a.start.localeCompare(b.start))
          .map(({ start, end }) => ({ start, end })),
      ]),
    ),
  );
  const set = (wd: number, ranges: Range[]) => setWeek((w) => ({ ...w, [wd]: ranges }));

  return (
    <div className="flex flex-col divide-y divide-stone-100 rounded-lg border border-stone-200">
      {WEEK_ORDER.map((wd) => {
        const ranges = week[wd];
        const works = ranges.length > 0;
        return (
          <div key={wd} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
            <input type="hidden" name={`h${wd}`} value={ranges.map((r) => `${r.start}-${r.end}`).join(", ")} />
            <label className="flex w-32 items-center gap-2 text-sm font-medium text-stone-800">
              <input
                type="checkbox"
                checked={works}
                onChange={(e) => set(wd, e.target.checked ? [{ start: "08:00", end: "17:00" }] : [])}
                className="accent-teal-700"
              />
              {WEEKDAYS[wd]}
            </label>
            {works ? (
              <div className="flex flex-1 flex-wrap items-center gap-2">
                {ranges.map((r, i) => (
                  <span key={i} className="flex items-center gap-1.5 rounded-lg bg-stone-50 py-1 pr-1 pl-2">
                    <input
                      type="time"
                      step={900}
                      required
                      aria-label={`${WEEKDAYS[wd]}, tramo ${i + 1}: desde`}
                      value={r.start}
                      onChange={(e) => set(wd, ranges.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))}
                      className={field}
                    />
                    <span className="text-stone-400">–</span>
                    <input
                      type="time"
                      step={900}
                      required
                      aria-label={`${WEEKDAYS[wd]}, tramo ${i + 1}: hasta`}
                      value={r.end}
                      onChange={(e) => set(wd, ranges.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))}
                      className={field}
                    />
                    <button
                      type="button"
                      onClick={() => set(wd, ranges.filter((_, j) => j !== i))}
                      className="rounded p-1 text-stone-400 hover:bg-stone-200 hover:text-stone-700"
                      title="Quitar tramo"
                    >
                      <Icon name="close" className="size-3.5" />
                      <span className="sr-only">Quitar tramo</span>
                    </button>
                  </span>
                ))}
                <button
                  type="button"
                  onClick={() => set(wd, [...ranges, { start: ranges.at(-1)?.end ?? "14:00", end: "18:00" }])}
                  className="flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50"
                >
                  <Icon name="plus" className="size-3.5" /> Tramo
                </button>
              </div>
            ) : (
              <span className="text-sm text-stone-500">No trabaja</span>
            )}
            {wd === 1 && works && (
              <button
                type="button"
                onClick={() => setWeek((w) => ({ ...w, ...Object.fromEntries([2, 3, 4, 5].map((d) => [d, ranges.map((r) => ({ ...r }))])) }))}
                className="ml-auto text-xs font-medium text-stone-600 underline-offset-2 hover:text-stone-900 hover:underline"
              >
                Copiar a martes–viernes
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}
