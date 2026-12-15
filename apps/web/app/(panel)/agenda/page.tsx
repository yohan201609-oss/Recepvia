import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { deleteTimeOff } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { NewAppointmentForm, NewTimeOffForm } from "@/components/agenda-forms";
import { AppointmentRow } from "@/components/appointment-row";
import { Icon } from "@/components/icons";
import { Loading } from "@/components/loading";
import { Drawer, EmptyState, PageHeader } from "@/components/page";
import { btn, btnSecondary, h2, panel, proColor } from "@/components/ui";
import { api, type Agenda, type Config, type Me } from "@/lib/api";
import { addDays, dayNumber, localDate, longDay, minutesOfDay, mondayOf, shortTime, time, weekdayShort } from "@/lib/format";

export const metadata: Metadata = { title: "Agenda · Recepvia" };

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const HOUR_PX = 56;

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
  const { semana, dia } = await searchParams;
  const monday = mondayOf(typeof semana === "string" && ISO_DAY.test(semana) ? semana : today);
  const sunday = addDays(monday, 6);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const selected = typeof dia === "string" && days.includes(dia) ? dia : days.includes(today) ? today : monday;
  const [agenda, cfg] = await Promise.all([api<Agenda>(`/dashboard/agenda?from=${monday}&to=${sunday}`), api<Config>("/dashboard/config")]);
  const tz = agenda.timezone;
  const href = (week: string, day?: string) => `/agenda?semana=${week}${day ? `&dia=${day}` : ""}`;
  const formDate = selected < today ? today : selected;

  const dayAppts = agenda.appointments.filter((a) => localDate(a.startsAt, tz) === selected);
  const dayBlocks = agenda.timeOff.filter((t) => localDate(t.startsAt, tz) <= selected && selected <= localDate(t.endsAt, tz));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Agenda"
        subtitle={`Semana del ${longDay(monday)} al ${longDay(sunday)}`}
        actions={
          <>
            <nav aria-label="Cambiar de semana" className="flex items-center rounded-lg border border-stone-300 bg-white shadow-xs">
              <Link href={href(addDays(monday, -7))} className="rounded-l-lg p-2 text-stone-600 hover:bg-stone-50" title="Semana anterior">
                <Icon name="left" className="size-4.5" />
                <span className="sr-only">Semana anterior</span>
              </Link>
              <Link href="/agenda" className="border-x border-stone-300 px-3 py-2 text-sm font-medium text-stone-800 hover:bg-stone-50">
                Hoy
              </Link>
              <Link href={href(addDays(monday, 7))} className="rounded-r-lg p-2 text-stone-600 hover:bg-stone-50" title="Semana siguiente">
                <Icon name="right" className="size-4.5" />
                <span className="sr-only">Semana siguiente</span>
              </Link>
            </nav>
            <button popoverTarget="bloquear" className={btnSecondary}>
              <Icon name="lock" className="size-4" /> Bloquear
            </button>
            <button popoverTarget="nueva-cita" className={btn}>
              <Icon name="plus" className="size-4" /> Nueva cita
            </button>
          </>
        }
      />

      <ul aria-label="Profesionales" className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-stone-600">
        {agenda.professionals.map((p, i) => (
          <li key={p.id} className="flex items-center gap-2">
            <span aria-hidden="true" className={`size-2.5 rounded-full ${proColor(i).dot}`} />
            {p.name}
          </li>
        ))}
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2.5 rounded-sm bg-[repeating-linear-gradient(135deg,#fcd34d_0_3px,#fef3c7_3px_6px)]" />
          Bloqueado
        </li>
        <li className="flex items-center gap-2">
          <span aria-hidden="true" className="size-2.5 rounded-sm border border-stone-300 bg-stone-100" />
          Fuera de horario
        </li>
      </ul>

      <WeekGrid agenda={agenda} hours={cfg.professionals} days={days} today={today} selected={selected} now={now} href={(d) => href(monday, d)} />

      <section className={panel} aria-labelledby="dia">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 px-5 py-4">
          <h2 id="dia" className={`${h2} first-letter:uppercase`}>
            {longDay(selected)} {selected === today && <span className="ml-1 text-xs font-medium text-teal-700">Hoy</span>}
          </h2>
          <span className="text-sm text-stone-500">{dayAppts.filter((a) => a.status !== "CANCELLED").length} citas</span>
        </div>
        {dayBlocks.length > 0 && (
          <ul className="flex flex-col gap-1 px-5 pt-3">
            {dayBlocks.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <Icon name="lock" className="size-4 shrink-0" />
                <span className="flex-1">
                  {t.professional ? t.professional.name : "Toda la clínica"}: {localDate(t.startsAt, tz) === selected ? time(t.startsAt, tz) : "todo el día"} –{" "}
                  {localDate(t.endsAt, tz) === selected ? time(t.endsAt, tz) : "sigue"}
                  {t.reason && ` · ${t.reason}`}
                </span>
                <ActionForm action={deleteTimeOff} confirm="¿Quitar este bloqueo?">
                  <input type="hidden" name="id" value={t.id} />
                  <button className="text-xs font-medium underline underline-offset-2 hover:text-amber-950">Quitar</button>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
        {dayAppts.length ? (
          <ul className="divide-y divide-stone-100 px-5">
            {dayAppts.map((a) => (
              <AppointmentRow key={a.id} a={a} tz={tz} now={now} showProfessional />
            ))}
          </ul>
        ) : (
          <EmptyState icon="calendar" title="Sin citas este día" />
        )}
      </section>

      <Drawer id="nueva-cita" title="Nueva cita" description="El paciente recibirá los recordatorios por WhatsApp.">
        <NewAppointmentForm services={agenda.services} professionals={agenda.professionals} defaultDate={formDate} />
      </Drawer>
      <Drawer id="bloquear" title="Bloquear horario" description="El asistente no ofrecerá ese tramo a los pacientes.">
        <NewTimeOffForm professionals={agenda.professionals} defaultDate={formDate} />
      </Drawer>
    </div>
  );
}

/**
 * Semana en cuadrícula: una columna por día y, dentro, un carril por profesional para que sus citas no se tapen.
 * En móvil solo la fila de días, que sirve para elegir el día de la lista de abajo.
 */
function WeekGrid({
  agenda,
  hours: workHours,
  days,
  today,
  selected,
  now,
  href,
}: {
  agenda: Agenda;
  hours: Config["professionals"];
  days: string[];
  today: string;
  selected: string;
  now: number;
  href: (day: string) => string;
}) {
  const tz = agenda.timezone;
  const appts = agenda.appointments.filter((a) => a.status !== "CANCELLED");
  const endMin = (iso: string) => minutesOfDay(iso, tz) || 1440; // termina a medianoche → 24:00
  // De 8:00 a 18:00, ampliado si alguna cita cae fuera.
  const startH = Math.min(8, ...appts.map((a) => Math.floor(minutesOfDay(a.startsAt, tz) / 60)));
  const endH = Math.max(18, ...appts.map((a) => Math.ceil(endMin(a.endsAt) / 60)));
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const height = hours.length * HOUR_PX;
  const top = (min: number) => ((min - startH * 60) / 60) * HOUR_PX;
  const lanes = Math.max(1, agenda.professionals.length);
  const lane = (professionalId: string | null) => agenda.professionals.findIndex((p) => p.id === professionalId);
  const inLane = (l: number) => ({ left: `calc(${(l / lanes) * 100}% + 2px)`, width: `calc(${100 / lanes}% - 4px)` });
  const nowMin = minutesOfDay(new Date(now).toISOString(), tz);

  return (
    <div className={`${panel} overflow-hidden`}>
      <div className="grid grid-cols-7 border-b border-stone-200 md:grid-cols-[3.5rem_repeat(7,1fr)]">
        <div className="hidden md:block" />
        {days.map((d) => {
          const count = appts.filter((a) => localDate(a.startsAt, tz) === d).length;
          const isSel = d === selected;
          return (
            <Link
              key={d}
              href={href(d)}
              scroll={false}
              aria-current={isSel ? "date" : undefined}
              className={`flex flex-col items-center gap-0.5 border-l border-stone-100 py-2.5 first:border-l-0 md:first:border-l-0 ${isSel ? "bg-teal-50" : "hover:bg-stone-50"}`}
            >
              <span className={`text-xs font-medium uppercase ${d === today ? "text-teal-700" : "text-stone-500"}`}>{weekdayShort(d)}</span>
              <span className={`grid size-8 place-items-center rounded-full text-sm font-semibold ${d === today ? "bg-teal-700 text-white" : "text-stone-900"}`}>{dayNumber(d)}</span>
              <span className="text-[11px] text-stone-500">{count ? `${count} ${count === 1 ? "cita" : "citas"}` : "—"}</span>
            </Link>
          );
        })}
      </div>

      <div className="hidden max-h-[38rem] overflow-y-auto md:block">
        <div className="relative grid grid-cols-[3.5rem_repeat(7,1fr)]" style={{ height }}>
          <div className="relative">
            {hours.slice(1).map((h) => (
              <span key={h} className="absolute right-2 -translate-y-1/2 text-[11px] whitespace-nowrap text-stone-500 tabular-nums" style={{ top: top(h * 60) }}>
                {`${h % 12 || 12} ${h < 12 ? "a. m." : "p. m."}`}
              </span>
            ))}
          </div>
          {days.map((d) => (
            <div key={d} className={`relative border-l border-stone-200/70 ${d === selected ? "bg-teal-100/40" : "bg-stone-100/70"}`}>
              {/* Fondo gris = fuera del horario; en blanco, las horas en que atiende cada profesional (su carril). */}
              {agenda.professionals.flatMap((p, l) =>
                (workHours.find((w) => w.id === p.id)?.weeklyHours ?? [])
                  .filter((w) => w.weekday === new Date(`${d}T12:00:00Z`).getUTCDay())
                  .map((w) => {
                    const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
                    return <div key={`${p.id}${w.start}`} className="absolute bg-white" style={{ top: top(toMin(w.start)), height: top(toMin(w.end)) - top(toMin(w.start)), left: `${(l / lanes) * 100}%`, width: `${100 / lanes}%` }} />;
                  }),
              )}
              {hours.slice(1).map((h) => (
                <div key={h} className="absolute inset-x-0 border-t border-stone-200/60" style={{ top: top(h * 60) }} />
              ))}

              {agenda.timeOff
                .filter((t) => localDate(t.startsAt, tz) <= d && d <= localDate(t.endsAt, tz))
                .map((t) => {
                  const y1 = Math.max(0, top(localDate(t.startsAt, tz) === d ? minutesOfDay(t.startsAt, tz) : 0));
                  const y2 = Math.min(height, top(localDate(t.endsAt, tz) === d ? endMin(t.endsAt) : 1440));
                  const l = lane(t.professionalId);
                  if (y2 <= y1) return null;
                  return (
                    <div
                      key={t.id}
                      title={`Bloqueado${t.professional ? ` (${t.professional.name})` : ""}${t.reason ? `: ${t.reason}` : ""}`}
                      className="absolute rounded-md border border-amber-300 bg-[repeating-linear-gradient(135deg,#fde68a_0_4px,#fffbeb_4px_10px)]"
                      style={{ top: y1, height: y2 - y1, ...(l < 0 ? { left: 2, right: 2 } : inLane(l)) }}
                    />
                  );
                })}

              {appts
                .filter((a) => localDate(a.startsAt, tz) === d)
                .map((a) => {
                  const l = Math.max(0, lane(a.professionalId));
                  const y = top(minutesOfDay(a.startsAt, tz));
                  const h = Math.max(24, top(endMin(a.endsAt)) - y);
                  return (
                    <Link
                      key={a.id}
                      href={`${href(d)}#cita-${a.id}`}
                      scroll={false}
                      title={`${time(a.startsAt, tz)} ${a.patient.name ?? a.patient.phone} · ${a.service.name} · ${a.professional.name}`}
                      className={`absolute overflow-hidden rounded-md border-l-[3px] px-1.5 py-1 text-[11px] leading-tight shadow-xs hover:z-10 hover:shadow-md ${proColor(l).block} ${Date.parse(a.endsAt) <= now ? "opacity-55" : ""}`}
                      style={{ top: y + 1, height: h - 2, ...inLane(l) }}
                    >
                      <span className="flex items-center gap-1 font-semibold tabular-nums">
                        {shortTime(a.startsAt, tz)}
                        {a.status === "CONFIRMED" && <Icon name="check" className="size-3" />}
                      </span>
                      <span className="block truncate">{a.patient.name ?? a.patient.phone}</span>
                    </Link>
                  );
                })}

              {d === today && nowMin > startH * 60 && nowMin < endH * 60 && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-20 border-t-2 border-red-500" style={{ top: top(nowMin) }}>
                  <span className="absolute -top-[5px] -left-[5px] size-2 rounded-full bg-red-500" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
