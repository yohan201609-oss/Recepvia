import type { Metadata } from "next";
import { Suspense } from "react";
import { setBaseline } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Loading } from "@/components/loading";
import { PageHeader, Stat } from "@/components/page";
import { btn, btnGhost, card, h2, hint, input, label, muted, panel } from "@/components/ui";
import { api, type MonthResult, type Results as ResultsData } from "@/lib/api";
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
/** 45 → "45 s", 200 → "3 min", 4000 → "1 h 7 min". */
const duration = (s: number | null) => {
  if (s === null) return "—";
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
};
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
  const { baselineNoShowRate, months: rows } = await api<ResultsData>("/dashboard/results");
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

      <div className="grid gap-4 lg:grid-cols-2">
        <NoShowComparison baseline={baselineNoShowRate} rows={rows} />
        <section className={`${card} flex flex-col gap-4`} aria-labelledby="g-respuesta">
          <div>
            <h2 id="g-respuesta" className={h2}>
              Tiempo de respuesta
            </h2>
            <p className={`${muted} mt-0.5`}>Lo que tarda un paciente en recibir respuesta cuando escribe, sea del asistente o del equipo.</p>
          </div>
          <div>
            <p className="text-5xl font-semibold tracking-tight tabular-nums text-stone-950">{duration(current?.responseSeconds ?? null)}</p>
            <p className={`${muted} mt-1`}>
              este mes: la mitad de los pacientes recibió respuesta en menos de eso.
              {prev && prev.responseSeconds !== null && ` En ${prevMonth}: ${duration(prev.responseSeconds)}.`}
            </p>
          </div>
        </section>
      </div>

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
                <th scope="col" className="px-4 py-2.5 text-right">Lista de espera</th>
                <th scope="col" className="px-5 py-2.5 text-right">Respuesta</th>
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
                  <td className="px-4 py-2.5 text-right">{r.recoveredFromWaitlist}</td>
                  <td className="px-5 py-2.5 text-right">{duration(r.responseSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-stone-100 px-5 py-3 text-xs text-stone-500">
          Confirmación: citas del mes (sin canceladas) que el paciente confirmó. Inasistencia: no vinieron sobre atendidas + no vinieron. «Con la clínica
          cerrada»: pedidas fuera del horario de todos los profesionales. Respuesta: mediana del tiempo hasta la primera respuesta cada vez que el paciente escribe.
        </p>
      </section>
    </div>
  );
}

/**
 * El argumento de venta: inasistencias antes de Recepvia (las dice la clínica) frente a los últimos 3 meses juntos,
 * que con pocas citas al mes dan una cifra más estable que el mes en curso.
 */
function NoShowComparison({ baseline, rows }: { baseline: number | null; rows: MonthResult[] }) {
  const recent = rows.slice(-3);
  const noShows = recent.reduce((n, r) => n + r.noShows, 0);
  const attended = recent.reduce((n, r) => n + r.completed, 0);
  const now = noShows + attended ? Math.round((noShows / (noShows + attended)) * 1000) / 10 : null;
  const diff = baseline !== null && now !== null ? Math.round((now - baseline) * 10) / 10 : null;

  const form = (
    <ActionForm action={setBaseline} saved="Guardado" className="flex flex-wrap items-end gap-3">
      <label className={label}>
        Inasistencia antes de Recepvia (%)
        {/* Texto y no number: un input number descarta la coma en algunos navegadores ("22,5" → 225). */}
        <input
          name="noShowRate"
          inputMode="decimal"
          pattern="(100|\d{1,2})([.,]\d{1,2})?"
          title="Un porcentaje entre 0 y 100, por ejemplo 18 o 22,5"
          defaultValue={baseline?.toLocaleString("es-DO") ?? ""}
          placeholder="20"
          autoComplete="off"
          className={`${input} w-28`}
        />
        <span className={hint}>Déjalo vacío para quitarla.</span>
      </label>
      <button type="submit" className={baseline === null ? btn : btnGhost}>
        Guardar
      </button>
    </ActionForm>
  );

  return (
    <section className={`${card} flex flex-col gap-4`} aria-labelledby="g-antes">
      <div>
        <h2 id="g-antes" className={h2}>
          Inasistencias: antes y ahora
        </h2>
        <p className={`${muted} mt-0.5`}>De cada 100 pacientes con cita, cuántos no venían antes de Recepvia y cuántos no vienen ahora.</p>
      </div>
      {baseline === null ? (
        <>
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Falta la cifra de antes. Pídela a la clínica (de su agenda de los meses previos) para poder comparar.
          </p>
          {form}
        </>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-stone-50 p-3">
              <dt className="text-xs text-stone-500">Antes</dt>
              <dd className="text-3xl font-semibold tabular-nums text-stone-950">{pct(baseline)}</dd>
            </div>
            <div className="rounded-lg bg-stone-50 p-3">
              <dt className="text-xs text-stone-500">Últimos 3 meses</dt>
              <dd className="text-3xl font-semibold tabular-nums text-stone-950">{pct(now)}</dd>
            </div>
          </dl>
          <p className="text-sm text-stone-700">
            {diff === null ? (
              "Aún no hay citas atendidas o marcadas como «no vino» para comparar."
            ) : diff === 0 ? (
              "Igual que antes."
            ) : (
              <>
                <span className={`font-medium ${diff < 0 ? "text-emerald-700" : "text-red-700"}`}>
                  {diff < 0 ? "▼" : "▲"} {Math.abs(diff).toLocaleString("es-DO")} puntos
                </span>{" "}
                {diff < 0 ? "menos inasistencias que antes de Recepvia." : "más inasistencias que antes de Recepvia."}
              </>
            )}
          </p>
          <details className="text-sm">
            <summary className="cursor-pointer text-stone-500 hover:text-stone-800">Cambiar la cifra de antes</summary>
            <div className="mt-3">{form}</div>
          </details>
        </>
      )}
    </section>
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
