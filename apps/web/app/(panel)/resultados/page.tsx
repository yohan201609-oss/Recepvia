import type { Metadata } from "next";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { h1, muted } from "@/components/ui";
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

async function Results() {
  const rows = await api<MonthResult[]>("/dashboard/results");
  const current = rows.at(-1);
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className={h1}>Resultados</h1>
        <p className={muted}>Últimos 6 meses, en la hora de la clínica.</p>
      </div>

      {current && (
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Stat label="Citas agendadas por WhatsApp este mes" value={String(current.bookedByAgent)} />
          <Stat label="De ellas, con la clínica cerrada" value={String(current.bookedByAgentAfterHours)} />
          <Stat label="Tasa de confirmación" value={pct(current.confirmationRate)} />
          <Stat label="Huecos recuperados por lista de espera" value={String(current.recoveredFromWaitlist)} />
        </dl>
      )}

      <div className="overflow-x-auto rounded-lg border border-zinc-200 bg-white">
        <table className="w-full text-sm">
          <caption className="sr-only">Resultados por mes</caption>
          <thead className="bg-zinc-50 text-left text-xs font-medium text-zinc-600">
            <tr>
              <th scope="col" className="px-4 py-2">Mes</th>
              <th scope="col" className="px-4 py-2 text-right">Por WhatsApp</th>
              <th scope="col" className="px-4 py-2 text-right">Con la clínica cerrada</th>
              <th scope="col" className="px-4 py-2 text-right">Citas del mes</th>
              <th scope="col" className="px-4 py-2 text-right">Confirmación</th>
              <th scope="col" className="px-4 py-2 text-right">No vinieron</th>
              <th scope="col" className="px-4 py-2 text-right">Inasistencia</th>
              <th scope="col" className="px-4 py-2 text-right">Lista de espera</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 tabular-nums">
            {rows.toReversed().map((r) => (
              <tr key={r.month}>
                <th scope="row" className="px-4 py-2 text-left font-medium text-zinc-900 first-letter:uppercase">
                  {monthLabel(r.month)}
                </th>
                <td className="px-4 py-2 text-right">{r.bookedByAgent}</td>
                <td className="px-4 py-2 text-right">{r.bookedByAgentAfterHours}</td>
                <td className="px-4 py-2 text-right">{r.appointments}</td>
                <td className="px-4 py-2 text-right">{pct(r.confirmationRate)}</td>
                <td className="px-4 py-2 text-right">{r.noShows}</td>
                <td className="px-4 py-2 text-right">{pct(r.noShowRate)}</td>
                <td className="px-4 py-2 text-right">{r.recoveredFromWaitlist}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-zinc-500">
        Confirmación: citas del mes (sin canceladas) que el paciente confirmó. Inasistencia: no vinieron sobre atendidas + no vinieron. &quot;Con la clínica cerrada&quot;: pedidas fuera del horario de todos los profesionales.
      </p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white p-4">
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums text-zinc-900">{value}</dd>
    </div>
  );
}
