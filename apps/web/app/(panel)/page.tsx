import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { NewAppointmentForm } from "@/components/agenda-forms";
import { AppointmentRow } from "@/components/appointment-row";
import { Icon } from "@/components/icons";
import { Loading } from "@/components/loading";
import { Drawer, EmptyState, Stat } from "@/components/page";
import { avatarColor, h2, initials, panel, proColor } from "@/components/ui";
import { api, type Agenda, type ConversationSummary, type Me } from "@/lib/api";
import { addDays, localDate, longDay, phone, time, weekdayShort } from "@/lib/format";

export const metadata: Metadata = { title: "Hoy · Recepvia" };

export default function TodayPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Today />
    </Suspense>
  );
}

const hourIn = (iso: string, tz: string) => Number(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", hourCycle: "h23" }).format(new Date(iso)));
const greeting = (h: number) => (h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches");

/** "en 35 min", "en 2 h 10 min" */
function inMinutes(ms: number) {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `en ${m} min` : `en ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

const isActive = (a: Agenda["appointments"][number]) => a.status === "BOOKED" || a.status === "CONFIRMED";

async function Today() {
  const me = await api<Me>("/auth/me");
  const now = Date.parse(me.now);
  const today = me.today;
  // Hoy y los 7 días siguientes: así un día sin citas sigue mostrando qué viene.
  const [agenda, conversations] = await Promise.all([
    api<Agenda>(`/dashboard/agenda?from=${today}&to=${addDays(today, 7)}`),
    api<ConversationSummary[]>("/dashboard/conversations"),
  ]);
  const tz = agenda.timezone;
  const todays = agenda.appointments.filter((a) => localDate(a.startsAt, tz) === today);
  const active = todays.filter((a) => a.status !== "CANCELLED");
  const confirmed = active.filter((a) => a.status === "CONFIRMED").length;
  const unconfirmed = active.filter((a) => a.status === "BOOKED" && Date.parse(a.startsAt) > now).length;
  const done = active.filter((a) => a.status === "COMPLETED").length;
  const upcoming = agenda.appointments.filter((a) => isActive(a) && Date.parse(a.endsAt) > now);
  const next = upcoming[0];
  const later = upcoming.filter((a) => localDate(a.startsAt, tz) !== today);
  const waiting = conversations.filter((c) => c.needsHuman);
  const timeOff = agenda.timeOff.filter((t) => localDate(t.startsAt, tz) <= today && today <= localDate(t.endsAt, tz));

  const summary = active.length
    ? `Hoy hay ${active.length} ${active.length === 1 ? "cita" : "citas"}${unconfirmed ? `, ${unconfirmed} sin confirmar` : ""}.`
    : later.length
      ? `Hoy no hay citas. En los próximos 7 días hay ${later.length}.`
      : "Hoy no hay citas. El asistente sigue atendiendo por WhatsApp.";

  return (
    <div className="flex flex-col gap-6">
      <section className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-teal-800 via-teal-700 to-emerald-600 p-6 text-white shadow-md sm:p-8">
        <div aria-hidden="true" className="absolute -top-20 -right-16 size-64 rounded-full bg-white/10" />
        <div aria-hidden="true" className="absolute right-40 -bottom-24 size-56 rounded-full bg-amber-300/15" />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-sm font-medium text-teal-100 first-letter:uppercase">{longDay(today)}</p>
            <h1 className="mt-1 text-3xl font-semibold tracking-tight">{greeting(hourIn(me.now, tz))}</h1>
            <p className="mt-2 max-w-md text-teal-50">{summary}</p>
            <button
              popoverTarget="nueva-cita"
              className="mt-5 inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-teal-900 shadow-sm hover:bg-amber-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              <Icon name="plus" className="size-4" /> Nueva cita
            </button>
          </div>
          {next && (
            <a
              href={localDate(next.startsAt, tz) === today ? `#cita-${next.id}` : "/agenda"}
              className="w-full rounded-xl bg-white/10 p-4 ring-1 ring-white/20 backdrop-blur hover:bg-white/15 sm:w-auto sm:min-w-72"
            >
              <p className="flex items-center gap-1.5 text-xs font-medium tracking-wide text-amber-200 uppercase">
                <Icon name="clock" className="size-3.5" />
                {Date.parse(next.startsAt) <= now
                  ? "En curso"
                  : localDate(next.startsAt, tz) === today
                    ? `Próxima · ${inMinutes(Date.parse(next.startsAt) - now)}`
                    : `Próxima · ${longDay(localDate(next.startsAt, tz))}`}
              </p>
              <p className="mt-1.5 text-lg font-semibold">{next.patient.name ?? phone(next.patient.phone)}</p>
              <p className="text-sm text-teal-50">
                {time(next.startsAt, tz)} · {next.service.name}
              </p>
              <p className="text-sm text-teal-100/80">con {next.professional.name}</p>
            </a>
          )}
        </div>
      </section>

      {waiting.length > 0 && (
        <section aria-labelledby="esperan" className="flex flex-wrap items-center gap-4 rounded-xl border border-red-200 bg-red-50 p-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-full bg-red-100 text-red-700">
            <Icon name="alert" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="esperan" className="text-sm font-semibold text-red-900">
              {waiting.length === 1 ? "1 paciente espera a alguien del equipo" : `${waiting.length} pacientes esperan a alguien del equipo`}
            </h2>
            <p className="truncate text-sm text-red-800/80">
              {waiting
                .slice(0, 3)
                .map((c) => c.patient.name ?? phone(c.patient.phone))
                .join(", ")}
            </p>
          </div>
          <Link href={`/conversaciones/${waiting[0].id}`} className="rounded-lg bg-red-600 px-3.5 py-2 text-sm font-semibold text-white shadow-xs hover:bg-red-700">
            Responder
          </Link>
        </section>
      )}

      <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Citas hoy" value={active.length} icon="calendar" tone="teal" foot={later.length ? `${later.length} más esta semana` : undefined} />
        <Stat label="Confirmadas" value={confirmed} icon="check" tone="emerald" foot={active.length ? `${Math.round((confirmed / active.length) * 100)} % del día` : "Confirman con un botón"} />
        <Stat label="Sin confirmar" value={unconfirmed} icon="clock" tone="sky" foot="Recordatorio 24 h y 2 h antes" />
        <Stat label="Atendidas" value={done} icon="user" tone="amber" foot={active.length ? `de ${active.length} del día` : undefined} />
      </dl>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex flex-col gap-4 lg:col-span-2">
          {timeOff.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
              {timeOff.map((t) => (
                <li key={t.id} className="flex items-center gap-2">
                  <Icon name="lock" className="size-4 shrink-0" />
                  Bloqueado {t.professional ? t.professional.name : "toda la clínica"}: {time(t.startsAt, tz)} – {time(t.endsAt, tz)}
                  {t.reason && ` · ${t.reason}`}
                </li>
              ))}
            </ul>
          )}
          {todays.length === 0 ? (
            <section className={panel} aria-label="Agenda de hoy">
              <EmptyState icon="today" title="Día sin citas en la agenda">
                Si un paciente escribe, el asistente le ofrece los huecos libres. También puedes{" "}
                <Link href="/agenda" className="font-medium text-teal-700 underline-offset-2 hover:underline">
                  ver la semana
                </Link>
                .
              </EmptyState>
            </section>
          ) : (
            agenda.professionals.map((p, i) => {
              const appts = todays.filter((a) => a.professionalId === p.id);
              if (!appts.length) return null;
              return (
                <section key={p.id} className={panel} aria-labelledby={`pro-${p.id}`}>
                  <div className="flex items-center gap-3 border-b border-stone-100 px-5 py-4">
                    <span aria-hidden="true" className={`grid size-9 place-items-center rounded-full text-xs font-semibold text-white ${proColor(i).dot}`}>
                      {initials(p.name)}
                    </span>
                    <h2 id={`pro-${p.id}`} className={`${h2} flex-1`}>
                      {p.name}
                    </h2>
                    <span className="text-sm text-stone-500">{appts.filter((a) => a.status !== "CANCELLED").length} citas</span>
                  </div>
                  <ul className="divide-y divide-stone-100 px-5">
                    {appts.map((a) => (
                      <AppointmentRow key={a.id} a={a} tz={tz} now={now} />
                    ))}
                  </ul>
                </section>
              );
            })
          )}

          <section className={panel} aria-labelledby="proximos">
            <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
              <h2 id="proximos" className={h2}>
                Próximos días
              </h2>
              <Link href="/agenda" className="text-sm font-medium text-teal-700 hover:text-teal-900">
                Ver agenda →
              </Link>
            </div>
            {later.length ? (
              <ul className="divide-y divide-stone-100">
                {later.slice(0, 6).map((a) => {
                  const d = localDate(a.startsAt, tz);
                  const pi = agenda.professionals.findIndex((p) => p.id === a.professionalId);
                  return (
                    <li key={a.id}>
                      <Link href={`/agenda?semana=${d}&dia=${d}#cita-${a.id}`} className="flex items-center gap-4 px-5 py-3 hover:bg-stone-50">
                        <span className="flex w-11 shrink-0 flex-col items-center rounded-lg bg-stone-100 py-1">
                          <span className="text-[10px] font-semibold text-stone-500 uppercase">{weekdayShort(d)}</span>
                          <span className="text-base leading-tight font-semibold text-stone-900">{Number(d.slice(8))}</span>
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-stone-900">{a.patient.name ?? phone(a.patient.phone)}</p>
                          <p className="truncate text-xs text-stone-500">
                            {time(a.startsAt, tz)} · {a.service.name}
                          </p>
                        </div>
                        <span className="hidden shrink-0 items-center gap-1.5 text-xs text-stone-600 sm:flex">
                          <span aria-hidden="true" className={`size-2 rounded-full ${proColor(Math.max(0, pi)).dot}`} />
                          {a.professional.name}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <EmptyState icon="calendar" title="Nada agendado esta semana" />
            )}
            {later.length > 6 && <p className="border-t border-stone-100 px-5 py-2.5 text-xs text-stone-500">y {later.length - 6} más esta semana</p>}
          </section>
        </div>

        <aside className={`${panel} self-start`} aria-labelledby="recientes">
          <div className="flex items-center justify-between border-b border-stone-100 px-5 py-4">
            <h2 id="recientes" className={h2}>
              WhatsApp reciente
            </h2>
            <Link href="/conversaciones" className="text-sm font-medium text-teal-700 hover:text-teal-900">
              Ver todo →
            </Link>
          </div>
          {conversations.length ? (
            <ul className="divide-y divide-stone-100">
              {conversations.slice(0, 5).map((c) => (
                <li key={c.id}>
                  <Link href={`/conversaciones/${c.id}`} className="flex items-start gap-3 px-5 py-3 hover:bg-stone-50">
                    <span aria-hidden="true" className={`relative grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold ${avatarColor(c.patient.phone)}`}>
                      {c.patient.name ? initials(c.patient.name) : <Icon name="user" className="size-4" />}
                      {c.needsHuman && <span className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full border-2 border-white bg-red-600" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-stone-900">{c.patient.name ?? phone(c.patient.phone)}</p>
                      <p className="line-clamp-2 text-xs text-stone-500">{c.lastMessage?.preview ?? "Sin mensajes"}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon="chat" title="Aún no escribe nadie">
              Las conversaciones del WhatsApp de la clínica aparecerán aquí.
            </EmptyState>
          )}
        </aside>
      </div>

      <Drawer id="nueva-cita" title="Nueva cita" description="El paciente recibirá los recordatorios por WhatsApp.">
        <NewAppointmentForm services={agenda.services} professionals={agenda.professionals} defaultDate={today} />
      </Drawer>
    </div>
  );
}
