import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { PageHeader, Stat } from "@/components/page";
import { card, panel, h2, muted } from "@/components/ui";
import { api, type MonthResult } from "@/lib/api";
import { monthLabel } from "@/lib/format";

export const metadata: Metadata = { title: "Resultados · Recepvia" };

export default function ResultsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Results />
    </Suspense>
  );
}

const pct = (v: number | null) => (v === null ? "—" : `${v.toLocaleString("es-DO")} %`);
const shortMonth = (month: string) => monthLabel(month).split(" ")[0].slice(0, 3);

/** "+3 vs. noviembre" / "−5 pts vs. noviembre". `better` dice si subir es bueno (las inasistencias, no). */
function Delta({ now, before, prevMonth, unit = "", better = "up" }: { now: number | null; before: number | null; prevMonth: string; unit?: string; better?: "up" | "down" }) {
  if (now === null || before === null) return <span>Sin datos del mes anterior</span>;
  const d = Math.round((now - before) * 10) / 10;
  if (d === 0) return <span>Igual que {prevMonth}</span>;
  const good = (d > 0) === (better === "up");
  return (
    <span>
      <span className={`font-medium ${good ? "text-emerald-700" : "text-red-700"}`}>
        {d > 0 ? "▲" : "▼"} {Math.abs(d).toLocaleString("es-DO")}
        {unit}
      </span>{" "}
      vs. {prevMonth}
    </span>
  );
}

async function Results() {
  const rows = await api<MonthResult[]>("/dashboard/results");
  const current = rows.at(-1);
  const prev = rows.at(-2) ?? null;
  const prevMonth = prev ? monthLabel(prev.month).split(" ")[0] : "";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Resultados" subtitle={current ? `${monthLabel(current.month)} · últimos 6 meses, en la hora de la clínica` : "Últimos 6 meses"} />

      {current && (
        <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Stat
            label="Agendadas por WhatsApp"
            value={current.bookedByAgent}
            icon="chat"
            tone="teal"
            foot={<Delta now={current.bookedByAgent} before={prev?.bookedByAgent ?? null} prevMonth={prevMonth} />}
          />
          <Stat
            label="Con la clínica cerrada"
            value={current.bookedByAgentAfterHours}
            icon="clock"
            tone="sky"
            foot={current.bookedByAgent ? `${Math.round((current.bookedByAgentAfterHours / current.bookedByAgent) * 100)} % de las de WhatsApp` : "Citas que nadie habría atendido"}
          />
          <Stat
            label="Tasa de confirmación"
            value={pct(current.confirmationRate)}
            icon="check"
            tone="emerald"
            foot={<Delta now={current.confirmationRate} before={prev?.confirmationRate ?? null} prevMonth={prevMonth} unit=" pts" />}
          />
          <Stat
            label="Inasistencia"
            value={pct(current.noShowRate)}
            icon="alert"
            tone="amber"
            foot={<Delta now={current.noShowRate} before={prev?.noShowRate ?? null} prevMonth={prevMonth} unit=" pts" better="down" />}
          />
        </dl>
      )}

      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <section className={card} aria-labelledby="g-whatsapp">
          <h2 id="g-whatsapp" className={h2}>
            Citas agendadas por WhatsApp
          </h2>
          <p className={`${muted} mt-0.5`}>Por mes. Pasa el ratón sobre una barra para ver el detalle.</p>
          <BarChart rows={rows} />
        </section>
        <section className={`${card} flex flex-col gap-4`} aria-labelledby="g-espera">
          <h2 id="g-espera" className={h2}>
            Lista de espera
          </h2>
          <div>
            <p className="text-5xl font-semibold tracking-tight tabular-nums text-stone-950">{rows.reduce((n, r) => n + r.recoveredFromWaitlist, 0)}</p>
            <p className={`${muted} mt-1`}>huecos recuperados en 6 meses: citas canceladas que volvió a ocupar un paciente de la lista.</p>
          </div>
          <div className="mt-auto rounded-lg bg-stone-50 p-3 text-sm text-stone-700">
            Este mes: <span className="font-semibold tabular-nums">{current?.recoveredFromWaitlist ?? 0}</span> · No vinieron:{" "}
            <span className="font-semibold tabular-nums">{current?.noShows ?? 0}</span>
          </div>
        </section>
      </div>

      <section className={panel} aria-labelledby="t-meses">
        <h2 id="t-meses" className={`${h2} px-5 pt-4 pb-3`}>
          Detalle por mes
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-y border-stone-100 bg-stone-50/80 text-left text-xs font-medium text-stone-600">
              <tr>
                <th scope="col" className="px-5 py-2.5">Mes</th>
                <th scope="col" className="px-4 py-2.5 text-right">Por WhatsApp</th>
                <th scope="col" className="px-4 py-2.5 text-right">Con la clínica cerrada</th>
                <th scope="col" className="px-4 py-2.5 text-right">Citas del mes</th>
                <th scope="col" className="px-4 py-2.5 text-right">Confirmación</th>
                <th scope="col" className="px-4 py-2.5 text-right">No vinieron</th>
                <th scope="col" className="px-4 py-2.5 text-right">Inasistencia</th>
                <th scope="col" className="px-5 py-2.5 text-right">Lista de espera</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-stone-700 tabular-nums">
              {rows.toReversed().map((r) => (
                <tr key={r.month} className="hover:bg-stone-50/60">
                  <th scope="row" className="px-5 py-2.5 text-left font-medium text-stone-900 first-letter:uppercase">
                    {monthLabel(r.month)}
                  </th>
                  <td className="px-4 py-2.5 text-right">{r.bookedByAgent}</td>
                  <td className="px-4 py-2.5 text-right">{r.bookedByAgentAfterHours}</td>
                  <td className="px-4 py-2.5 text-right">{r.appointments}</td>
                  <td className="px-4 py-2.5 text-right">{pct(r.confirmationRate)}</td>
                  <td className="px-4 py-2.5 text-right">{r.noShows}</td>
                  <td className="px-4 py-2.5 text-right">{pct(r.noShowRate)}</td>
                  <td className="px-5 py-2.5 text-right">{r.recoveredFromWaitlist}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-stone-100 px-5 py-3 text-xs text-stone-500">
          Confirmación: citas del mes (sin canceladas) que el paciente confirmó. Inasistencia: no vinieron sobre atendidas + no vinieron. «Con la clínica
          cerrada»: pedidas fuera del horario de todos los profesionales.
        </p>
      </section>
    </div>
  );
}

/** Columnas de una sola serie: un solo tono, sin leyenda; el valor encima de cada barra y el detalle al pasar el ratón. */
function BarChart({ rows }: { rows: MonthResult[] }) {
  const max = Math.max(1, ...rows.map((r) => r.bookedByAgent));
  return (
    <div className="mt-5">
      <ul className="flex h-48 items-end gap-2 border-b border-stone-200" aria-label="Citas por WhatsApp por mes">
        {rows.map((r) => (
          <li key={r.month} className="group relative flex h-full flex-1 flex-col items-center justify-end" tabIndex={0}>
            <span className="mb-1 text-xs font-medium tabular-nums text-stone-700">{r.bookedByAgent}</span>
            <span
              className="w-full max-w-6 rounded-t bg-teal-600 transition-colors group-hover:bg-teal-700 group-focus:bg-teal-700"
              style={{ height: `${(r.bookedByAgent / max) * 85}%`, minHeight: r.bookedByAgent ? 4 : 0 }}
            />
            <span
              role="tooltip"
              className="pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max rounded-lg bg-stone-900 px-3 py-2 text-xs text-white shadow-lg group-hover:block group-focus:block"
            >
              <span className="block font-medium first-letter:uppercase">{monthLabel(r.month)}</span>
              {r.bookedByAgent} por WhatsApp · {r.bookedByAgentAfterHours} con la clínica cerrada
            </span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex gap-2">
        {rows.map((r) => (
          <span key={r.month} className="flex-1 text-center text-xs text-stone-500 capitalize">
            {shortMonth(r.month)}
          </span>
        ))}
      </div>
    </div>
  );
}
