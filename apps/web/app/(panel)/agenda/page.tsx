import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { createAppointment, createTimeOff, deleteTimeOff } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { AppointmentRow } from "@/components/appointment-row";
import { Loading } from "@/components/loading";
import { btn, btnGhost, card, h1, h2, input, label, muted } from "@/components/ui";
import { api, type Agenda, type Me } from "@/lib/api";
import { addDays, localDate, longDay, mondayOf, time } from "@/lib/format";

export const metadata: Metadata = { title: "Agenda · Recepvia" };

export default function AgendaPage({ searchParams }: PageProps<"/agenda">) {
  return (
    <Suspense fallback={<Loading />}>
      <Week searchParams={searchParams} />
    </Suspense>
  );
}

async function Week({ searchParams }: Pick<PageProps<"/agenda">, "searchParams">) {
  const me = await api<Me>("/auth/me");
  const now = Date.parse(me.now);
  const today = me.today;
  const requested = (await searchParams).semana;
  const monday = mondayOf(typeof requested === "string" && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : today);
  const sunday = addDays(monday, 6);
  const agenda = await api<Agenda>(`/dashboard/agenda?from=${monday}&to=${sunday}`);
  const tz = agenda.timezone;
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className={h1}>Agenda</h1>
          <p className={muted}>
            Semana del {longDay(monday)} al {longDay(sunday)}
          </p>
        </div>
        <nav aria-label="Cambiar de semana" className="flex gap-2">
          <Link className={btnGhost} href={`/agenda?semana=${addDays(monday, -7)}`}>
            ← Anterior
          </Link>
          <Link className={btnGhost} href="/agenda">
            Esta semana
          </Link>
          <Link className={btnGhost} href={`/agenda?semana=${addDays(monday, 7)}`}>
            Siguiente →
          </Link>
        </nav>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <NewAppointment agenda={agenda} defaultDate={today < monday ? monday : today} />
        <NewTimeOff agenda={agenda} defaultDate={today < monday ? monday : today} />
      </div>

      {days.map((day) => {
        const appts = agenda.appointments.filter((a) => localDate(a.startsAt, tz) === day);
        const blocks = agenda.timeOff.filter((t) => localDate(t.startsAt, tz) <= day && day <= localDate(t.endsAt, tz));
        return (
          <section key={day} className={card} aria-labelledby={`d-${day}`}>
            <h2 id={`d-${day}`} className={`${h2} first-letter:uppercase ${day === today ? "text-teal-800" : ""}`}>
              {longDay(day)} {day === today && <span className="text-xs font-normal text-teal-700">(hoy)</span>}
            </h2>
            {blocks.length > 0 && (
              <ul className="mt-2 flex flex-col gap-1">
                {blocks.map((t) => (
                  <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-md bg-amber-50 px-3 py-1.5 text-sm text-amber-900">
                    <span>
                      Bloqueado {t.professional ? `(${t.professional.name})` : "(toda la clínica)"}: {localDate(t.startsAt, tz) === day ? time(t.startsAt, tz) : "todo el día"} –{" "}
                      {localDate(t.endsAt, tz) === day ? time(t.endsAt, tz) : "sigue"}
                      {t.reason && ` · ${t.reason}`}
                    </span>
                    <ActionForm action={deleteTimeOff} confirm="¿Quitar este bloqueo?">
                      <input type="hidden" name="id" value={t.id} />
                      <button className="text-xs underline underline-offset-2 hover:text-amber-950">Quitar</button>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            )}
            {appts.length ? (
              <ul className="divide-y divide-zinc-100">
                {appts.map((a) => (
                  <AppointmentRow key={a.id} a={a} tz={tz} now={now} showProfessional />
                ))}
              </ul>
            ) : (
              <p className={`${muted} mt-2`}>Sin citas.</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

function NewAppointment({ agenda, defaultDate }: { agenda: Agenda; defaultDate: string }) {
  return (
    <section className={card} aria-labelledby="nueva-cita">
      <h2 id="nueva-cita" className={h2}>
        Nueva cita
      </h2>
      <ActionForm action={createAppointment} reset className="mt-3 grid grid-cols-2 gap-3">
        <label className={label}>
          Teléfono
          <input name="phone" type="tel" required placeholder="809 555 1234" className={input} />
        </label>
        <label className={label}>
          Nombre
          <input name="name" placeholder="Opcional" className={input} />
        </label>
        <label className={label}>
          Servicio
          <select name="serviceId" required className={input}>
            {agenda.services.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.durationMinutes} min)
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Profesional
          <select name="professionalId" required className={input}>
            {agenda.professionals.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Fecha
          <input name="date" type="date" required defaultValue={defaultDate} className={input} />
        </label>
        <label className={label}>
          Hora
          <input name="time" type="time" required step={300} className={input} />
        </label>
        <div className="col-span-2">
          <button type="submit" className={btn}>
            Agendar
          </button>
        </div>
      </ActionForm>
    </section>
  );
}

function NewTimeOff({ agenda, defaultDate }: { agenda: Agenda; defaultDate: string }) {
  return (
    <section className={card} aria-labelledby="bloquear">
      <h2 id="bloquear" className={h2}>
        Bloquear horario
      </h2>
      <ActionForm action={createTimeOff} reset className="mt-3 grid grid-cols-2 gap-3">
        <label className={`${label} col-span-2`}>
          Para
          <select name="professionalId" className={input}>
            <option value="">Toda la clínica</option>
            {agenda.professionals.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className={label}>
          Desde
          <input name="from" type="datetime-local" required defaultValue={`${defaultDate}T12:00`} className={input} />
        </label>
        <label className={label}>
          Hasta
          <input name="to" type="datetime-local" required defaultValue={`${defaultDate}T14:00`} className={input} />
        </label>
        <label className={`${label} col-span-2`}>
          Motivo
          <input name="reason" placeholder="Opcional: vacaciones, reunión…" className={input} />
        </label>
        <label className="col-span-2 flex items-center gap-2 text-sm text-zinc-700">
          <input name="force" type="checkbox" /> Bloquear aunque haya citas (no se cancelan solas)
        </label>
        <div className="col-span-2">
          <button type="submit" className={btn}>
            Bloquear
          </button>
        </div>
      </ActionForm>
    </section>
  );
}
