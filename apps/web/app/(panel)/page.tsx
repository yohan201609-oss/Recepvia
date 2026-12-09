import type { Metadata } from "next";
import { Suspense } from "react";
import { AppointmentRow } from "@/components/appointment-row";
import { Loading } from "@/components/loading";
import { card, h1, h2, muted } from "@/components/ui";
import { api, type Agenda, type Me } from "@/lib/api";
import { longDay, time } from "@/lib/format";

export const metadata: Metadata = { title: "Hoy · Recepvia" };

export default function TodayPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Today />
    </Suspense>
  );
}

async function Today() {
  const me = await api<Me>("/auth/me");
  const now = Date.parse(me.now);
  const today = me.today;
  const agenda = await api<Agenda>(`/dashboard/agenda?from=${today}&to=${today}`);
  const tz = agenda.timezone;
  const active = agenda.appointments.filter((a) => a.status !== "CANCELLED");

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className={h1}>Hoy</h1>
        <p className={`${muted} first-letter:uppercase`}>
          {longDay(today)} · {active.length} {active.length === 1 ? "cita" : "citas"}
        </p>
      </div>

      {agenda.timeOff.length > 0 && (
        <ul className="flex flex-col gap-1 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {agenda.timeOff.map((t) => (
            <li key={t.id}>
              Bloqueado {t.professional ? `(${t.professional.name})` : "(toda la clínica)"}: {time(t.startsAt, tz)} – {time(t.endsAt, tz)}
              {t.reason && ` · ${t.reason}`}
            </li>
          ))}
        </ul>
      )}

      {agenda.professionals.map((p) => {
        const appts = agenda.appointments.filter((a) => a.professionalId === p.id);
        return (
          <section key={p.id} className={card} aria-labelledby={`pro-${p.id}`}>
            <h2 id={`pro-${p.id}`} className={h2}>
              {p.name}
            </h2>
            {appts.length ? (
              <ul className="divide-y divide-zinc-100">
                {appts.map((a) => (
                  <AppointmentRow key={a.id} a={a} tz={tz} now={now} />
                ))}
              </ul>
            ) : (
              <p className={`${muted} mt-2`}>Sin citas hoy.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}
