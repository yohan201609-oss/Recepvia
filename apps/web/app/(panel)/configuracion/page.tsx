import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { addMember, removeMember, resetMember, saveProfessional, saveService, updateClinic } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { FaqEditor } from "@/components/faq-editor";
import { HoursEditor } from "@/components/hours-editor";
import { Icon, type IconName } from "@/components/icons";
import { Loading } from "@/components/loading";
import { Drawer, EmptyState, PageHeader } from "@/components/page";
import { badge, btn, btnDanger, btnGhost, btnSecondary, card, h2, hint, initials, input, label, muted, panel, proColor, toggle } from "@/components/ui";
import { api, type Config, type Me, type TeamMember } from "@/lib/api";
import { hoursSummary } from "@/lib/format";

export const metadata: Metadata = { title: "Configuración · Recepvia" };

type Tab = "clinica" | "servicios" | "profesionales" | "equipo" | "privacidad";
const DURATIONS = [15, 20, 30, 45, 60, 75, 90, 120, 150, 180, 240];
const duration = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

export default function ConfigPage({ searchParams }: PageProps<"/configuracion">) {
  return (
    <Suspense fallback={<Loading />}>
      <Settings searchParams={searchParams} />
    </Suspense>
  );
}

/** Lo mínimo para que el asistente pueda atender y agendar. Cada paso lleva a su pestaña. */
function setupSteps(cfg: Config): { tab: Tab; label: string; detail: string; done: boolean }[] {
  const faq = cfg.clinic.faq ?? {};
  const pros = cfg.professionals.filter((p) => p.active);
  return [
    { tab: "clinica", label: "Datos de la clínica", detail: "Nombre y dirección", done: !!cfg.clinic.name && !!cfg.clinic.address },
    { tab: "clinica", label: "Preguntas frecuentes", detail: "Al menos horario y teléfono", done: !!faq.horario && !!faq.telefono },
    { tab: "profesionales", label: "Profesionales con horario", detail: "Quién atiende y cuándo", done: pros.some((p) => p.weeklyHours.length > 0) },
    {
      tab: "servicios",
      label: "Servicios",
      detail: "Con duración y quién los hace",
      done: cfg.services.some((s) => s.active && s.professionalIds.some((id) => pros.some((p) => p.id === id))),
    },
  ];
}

async function Settings({ searchParams }: Pick<PageProps<"/configuracion">, "searchParams">) {
  const [me, cfg, { seccion }] = await Promise.all([api<Me>("/auth/me"), api<Config>("/dashboard/config"), searchParams]);
  const steps = setupSteps(cfg);
  const pending = (t: Tab) => steps.some((s) => s.tab === t && !s.done);
  const tabs: { id: Tab; label: string; icon: IconName; count?: number }[] = [
    { id: "clinica", label: "Clínica y preguntas", icon: "today" },
    { id: "servicios", label: "Servicios", icon: "check", count: cfg.services.length },
    { id: "profesionales", label: "Profesionales y horarios", icon: "user", count: cfg.professionals.length },
    ...(me.role === "ADMIN"
      ? [
          { id: "equipo" as const, label: "Equipo", icon: "lock" as const },
          { id: "privacidad" as const, label: "Datos de pacientes", icon: "shield" as const },
        ]
      : []),
  ];
  const tab = tabs.find((t) => t.id === seccion)?.id ?? "clinica";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Configuración" subtitle="Lo que el asistente sabe de la clínica y cuándo puede agendar." />

      <SetupProgress steps={steps} />

      <nav aria-label="Apartados" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-stone-200 [scrollbar-width:none]">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={`/configuracion?seccion=${t.id}`}
            scroll={false}
            aria-current={t.id === tab ? "page" : undefined}
            className={`flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm ${t.id === tab ? "border-teal-700 font-medium text-teal-900" : "border-transparent text-stone-600 hover:border-stone-300 hover:text-stone-900"}`}
          >
            <Icon name={t.icon} className="size-4" />
            {t.label}
            {t.count !== undefined && <span className="rounded-full bg-stone-200/70 px-1.5 text-xs font-medium text-stone-700">{t.count}</span>}
            {pending(t.id) && (
              <span className="size-2 rounded-full bg-amber-500">
                <span className="sr-only">(falta completar)</span>
              </span>
            )}
          </Link>
        ))}
      </nav>

      {tab === "clinica" && <ClinicForm clinic={cfg.clinic} />}
      {tab === "servicios" && <Services cfg={cfg} />}
      {tab === "profesionales" && <Professionals cfg={cfg} />}
      {tab === "equipo" && <Team me={me} />}
      {tab === "privacidad" && (
        <section className={`${card} flex flex-wrap items-center justify-between gap-4`} aria-labelledby="privacidad">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-stone-100 text-stone-600">
              <Icon name="shield" />
            </span>
            <div>
              <h2 id="privacidad" className={h2}>
                Datos de un paciente
              </h2>
              <p className={muted}>Si un paciente pide una copia de sus datos o que los borres (Ley 172-13), búscalo por su teléfono.</p>
            </div>
          </div>
          <Link href="/configuracion/pacientes" className={btnSecondary}>
            Buscar paciente
          </Link>
        </section>
      )}
    </div>
  );
}

/** Quién entra al panel. Las contraseñas se generan aquí y se muestran una sola vez. */
async function Team({ me }: { me: Me }) {
  const team = await api<TeamMember[]>("/dashboard/staff");
  return (
    <div className="flex flex-col gap-6">
      <section className={panel} aria-labelledby="equipo">
        <div className="border-b border-stone-100 px-5 py-4">
          <h2 id="equipo" className={h2}>
            Quién entra al panel
          </h2>
          <p className={muted}>Recepción ve la agenda y las conversaciones. Un administrador además gestiona el equipo y los datos de pacientes.</p>
        </div>
        <ul className="divide-y divide-stone-100">
          {team.map((u) => (
            // El aviso con la contraseña (o el error) ocupa una línea entera debajo: el formulario es display:contents.
            <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-3 [&_[role=alert]]:order-2 [&_[role=status]]:order-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-stone-900">
                  {u.email} {u.id === me.userId && <span className="font-normal text-stone-500">(tú)</span>}
                </p>
                <span className={`${badge} ${u.role === "ADMIN" ? "bg-teal-50 text-teal-800 ring-teal-200" : "bg-stone-50 text-stone-700 ring-stone-200"}`}>
                  {u.role === "ADMIN" ? "Administrador" : "Recepción"}
                </span>
              </div>
              {u.id === me.userId ? (
                <Link href="/cuenta" className={btnGhost}>
                  Cambiar mi contraseña
                </Link>
              ) : (
                <>
                  <ActionForm action={resetMember} confirm={`¿Crear una contraseña nueva para ${u.email}? Su contraseña actual dejará de servir.`} className="contents">
                    <input type="hidden" name="id" value={u.id} />
                    <input type="hidden" name="email" value={u.email} />
                    <button type="submit" className={btnGhost}>
                      Contraseña nueva
                    </button>
                  </ActionForm>
                  <ActionForm action={removeMember} confirm={`¿Quitar a ${u.email} del panel? No podrá volver a entrar.`} className="order-1">
                    <input type="hidden" name="id" value={u.id} />
                    <button type="submit" className={btnDanger}>
                      Quitar
                    </button>
                  </ActionForm>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className={card} aria-labelledby="nuevo">
        <h2 id="nuevo" className={h2}>
          Añadir a alguien
        </h2>
        <p className={muted}>Se crea con una contraseña que verás una sola vez. Dásela en persona.</p>
        <ActionForm action={addMember} reset className="mt-4 flex flex-wrap items-end gap-3">
          <label className={`${label} min-w-64 flex-1`}>
            Email
            <input name="email" type="email" required maxLength={200} autoComplete="off" placeholder="recepcion@clinica.com" className={input} />
          </label>
          <label className={label}>
            Rol
            <select name="role" defaultValue="STAFF" className={input}>
              <option value="STAFF">Recepción</option>
              <option value="ADMIN">Administrador</option>
            </select>
          </label>
          <button type="submit" className={btn}>
            Añadir
          </button>
        </ActionForm>
      </section>
    </div>
  );
}

function SetupProgress({ steps }: { steps: ReturnType<typeof setupSteps> }) {
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) {
    return (
      <p className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
          <Icon name="check" className="size-4" />
        </span>
        Todo listo: el asistente tiene lo necesario para atender y agendar.
      </p>
    );
  }
  return (
    <section className={`${card} flex flex-col gap-4`} aria-labelledby="puesta">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="puesta" className={h2}>
            Puesta a punto
          </h2>
          <p className={muted}>
            {done} de {steps.length} pasos listos. Complétalos para que el asistente pueda agendar solo.
          </p>
        </div>
        <div className="h-2 w-40 overflow-hidden rounded-full bg-stone-200" role="progressbar" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done} aria-label="Pasos listos">
          <div className="h-full rounded-full bg-teal-600" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {steps.map((s, i) => (
          <li key={s.label}>
            <Link
              href={`/configuracion?seccion=${s.tab}`}
              scroll={false}
              className={`flex h-full items-start gap-3 rounded-lg border p-3 ${s.done ? "border-emerald-200 bg-emerald-50/60" : "border-amber-200 bg-amber-50/60 hover:bg-amber-50"}`}
            >
              <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${s.done ? "bg-emerald-600 text-white" : "bg-white text-amber-800 ring-1 ring-amber-300"}`}>
                {s.done ? <Icon name="check" className="size-3.5" /> : i + 1}
              </span>
              <span>
                <span className="block text-sm font-medium text-stone-900">{s.label}</span>
                <span className="block text-xs text-stone-600">{s.done ? "Listo" : s.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ClinicForm({ clinic }: { clinic: Config["clinic"] }) {
  return (
    <ActionForm action={updateClinic} saved="Cambios guardados." className="flex flex-col gap-6">
      <section className={`${card} grid gap-5 md:grid-cols-2`} aria-labelledby="datos">
        <div className="md:col-span-2">
          <h2 id="datos" className={h2}>
            Datos de la clínica
          </h2>
          <p className={muted}>El asistente se presenta con este nombre y los usa para decir dónde están.</p>
        </div>
        <label className={label}>
          Nombre
          <input name="name" required maxLength={120} defaultValue={clinic.name} placeholder="Clínica Dental Sonrisa" className={input} />
        </label>
        <label className={label}>
          Dirección
          <input name="address" maxLength={200} defaultValue={clinic.address ?? ""} placeholder="Calle, número, sector y ciudad" className={input} />
        </label>
        <label className={`${label} md:col-span-2`}>
          Enlace de Google Maps <span className={hint}>En Google Maps: Compartir → Copiar vínculo. El asistente lo envía a quien pregunte cómo llegar.</span>
          <div className="flex gap-2">
            <input name="mapsUrl" type="url" maxLength={500} placeholder="https://maps.app.goo.gl/…" defaultValue={clinic.mapsUrl ?? ""} className={input} />
            {clinic.mapsUrl && (
              <a href={clinic.mapsUrl} target="_blank" rel="noreferrer" className={`${btnSecondary} shrink-0`}>
                Probar
              </a>
            )}
          </div>
        </label>
      </section>

      <section className={`${card} flex flex-col gap-4`} aria-labelledby="faq">
        <div>
          <h2 id="faq" className={h2}>
            Preguntas frecuentes
          </h2>
          <p className={muted}>
            El asistente responde solo con lo que pongas aquí. Lo que no esté, no lo inventa: ofrece pasar al equipo. Escribe como se lo dirías a un paciente.
          </p>
        </div>
        <FaqEditor faq={clinic.faq} />
      </section>

      <div className="sticky bottom-4 z-10 flex items-center justify-end gap-3 rounded-xl border border-stone-200 bg-white/95 p-3 shadow-lg backdrop-blur">
        <span className="mr-auto hidden text-sm text-stone-500 sm:inline">Los cambios se aplican al asistente al momento.</span>
        <button type="submit" className={btn}>
          Guardar cambios
        </button>
      </div>
    </ActionForm>
  );
}

function Services({ cfg }: { cfg: Config }) {
  const proIndex = (id: string) => cfg.professionals.findIndex((p) => p.id === id);
  return (
    <section className="flex flex-col gap-4" aria-label="Servicios">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={muted}>El asistente solo ofrece los servicios activos, con su duración y el precio publicado. Pulsa uno para editarlo.</p>
        <button popoverTarget="nuevo-servicio" className={btn}>
          <Icon name="plus" className="size-4" /> Añadir servicio
        </button>
      </div>
      {cfg.services.length === 0 ? (
        <div className={panel}>
          <EmptyState icon="check" title="Todavía no hay servicios">
            Añade lo que la clínica ofrece (limpieza, evaluación…) con su duración, para que el asistente pueda agendarlo.
          </EmptyState>
        </div>
      ) : (
        <ul className={`${panel} divide-y divide-stone-100`}>
          {cfg.services.map((s) => (
            <li key={s.id}>
              <details className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 hover:bg-stone-50 [&::-webkit-details-marker]:hidden">
                  <div className="min-w-48 flex-1">
                    <p className={`text-sm font-semibold ${s.active ? "text-stone-900" : "text-stone-500"}`}>{s.name}</p>
                    <p className="text-xs text-stone-500">
                      {duration(s.durationMinutes)} · {s.priceText ?? "Sin precio publicado"}
                    </p>
                  </div>
                  <span className="flex -space-x-1.5" title={s.professionalIds.map((id) => cfg.professionals[proIndex(id)]?.name).join(", ")}>
                    {s.professionalIds.map((id) => {
                      const i = proIndex(id);
                      return i < 0 ? null : (
                        <span key={id} className={`grid size-7 place-items-center rounded-full text-[10px] font-semibold text-white ring-2 ring-white ${proColor(i).dot}`}>
                          {initials(cfg.professionals[i].name)}
                        </span>
                      );
                    })}
                  </span>
                  {s.professionalIds.length === 0 && <span className={`${badge} bg-amber-50 text-amber-800 ring-amber-200`}>Nadie lo hace</span>}
                  <span className={`${badge} ${s.active ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-stone-100 text-stone-600 ring-stone-200"}`}>
                    {s.active ? "Activo" : "Pausado"}
                  </span>
                  <Icon name="right" className="size-4 text-stone-400 transition-transform group-open:rotate-90" />
                </summary>
                <div className="border-t border-stone-100 bg-stone-50/60 px-5 py-5">
                  <ServiceForm service={s} professionals={cfg.professionals} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      <Drawer id="nuevo-servicio" title="Añadir servicio" description="Aparecerá en lo que ofrece el asistente.">
        <ServiceForm key={`nuevo-${cfg.services.length}`} professionals={cfg.professionals} />
      </Drawer>
    </section>
  );
}

function ServiceForm({ service, professionals }: { service?: Config["services"][number]; professionals: Config["professionals"] }) {
  const durations = service && !DURATIONS.includes(service.durationMinutes) ? [...DURATIONS, service.durationMinutes].sort((a, b) => a - b) : DURATIONS;
  return (
    <ActionForm action={saveService} reset={!service} saved={service ? "Guardado." : undefined} className="grid gap-4 sm:grid-cols-2">
      {service && <input type="hidden" name="id" value={service.id} />}
      <label className={`${label} sm:col-span-2`}>
        Nombre del servicio
        <input name="name" required maxLength={80} defaultValue={service?.name} placeholder="Ej.: Limpieza dental" className={input} />
      </label>
      <label className={label}>
        Duración
        <select name="durationMinutes" required defaultValue={service?.durationMinutes ?? 30} className={input}>
          {durations.map((m) => (
            <option key={m} value={m}>
              {duration(m)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Precio <span className={hint}>Tal como lo dirá el asistente</span>
        <input name="priceText" maxLength={60} placeholder="Desde RD$1,500" defaultValue={service?.priceText ?? ""} className={input} />
      </label>
      <fieldset className="sm:col-span-2">
        <legend className="text-sm font-medium text-stone-700">¿Quién lo hace?</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {professionals.map((p, i) => (
            <label
              key={p.id}
              className="flex cursor-pointer items-center gap-2 rounded-full border border-stone-300 bg-white py-1 pr-3 pl-1 text-sm text-stone-700 has-checked:border-teal-600 has-checked:bg-teal-50 has-checked:text-teal-900 has-focus-visible:ring-2 has-focus-visible:ring-teal-600"
            >
              <input type="checkbox" name="professionalIds" value={p.id} defaultChecked={service?.professionalIds.includes(p.id)} className="peer sr-only" />
              <span className={`grid size-6 place-items-center rounded-full text-[10px] font-semibold text-white ${proColor(i).dot}`}>{initials(p.name)}</span>
              {p.name}
              <Icon name="check" className="hidden size-3.5 text-teal-700 peer-checked:block" />
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-4 sm:col-span-2">
        <label className="flex items-center gap-2.5 text-sm text-stone-700">
          <input name="active" type="checkbox" defaultChecked={service?.active ?? true} className={toggle} />
          El asistente lo ofrece
        </label>
        <button type="submit" className={btn}>
          {service ? "Guardar" : "Añadir servicio"}
        </button>
      </div>
    </ActionForm>
  );
}

function Professionals({ cfg }: { cfg: Config }) {
  return (
    <section className="flex flex-col gap-4" aria-label="Profesionales y horarios">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={muted}>El asistente solo ofrece horas dentro de estos horarios. Para vacaciones o un día libre, usa «Bloquear» en la Agenda.</p>
        <button popoverTarget="nuevo-profesional" className={btn}>
          <Icon name="plus" className="size-4" /> Añadir profesional
        </button>
      </div>
      {cfg.professionals.length === 0 ? (
        <div className={panel}>
          <EmptyState icon="user" title="Todavía no hay profesionales">
            Añade a quienes atienden, con los días y horas en que reciben pacientes.
          </EmptyState>
        </div>
      ) : (
        <ul className={`${panel} divide-y divide-stone-100`}>
          {cfg.professionals.map((p, i) => (
            <li key={p.id}>
              <details className="group">
                <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4 hover:bg-stone-50 [&::-webkit-details-marker]:hidden">
                  <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold text-white ${p.active ? proColor(i).dot : "bg-stone-400"}`}>
                    {initials(p.name)}
                  </span>
                  <div className="min-w-48 flex-1">
                    <p className={`text-sm font-semibold ${p.active ? "text-stone-900" : "text-stone-500"}`}>{p.name}</p>
                    <p className="text-xs text-stone-500">{hoursSummary(p.weeklyHours)}</p>
                  </div>
                  <span className="text-xs text-stone-500">
                    {cfg.services.filter((s) => s.professionalIds.includes(p.id)).length} servicios
                  </span>
                  <span className={`${badge} ${p.active ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-stone-100 text-stone-600 ring-stone-200"}`}>
                    {p.active ? "Atiende" : "Pausado"}
                  </span>
                  <Icon name="right" className="size-4 text-stone-400 transition-transform group-open:rotate-90" />
                </summary>
                <div className="border-t border-stone-100 bg-stone-50/60 px-5 py-5">
                  <ProfessionalForm professional={p} />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      <Drawer id="nuevo-profesional" title="Añadir profesional" description="Marca los días que atiende y sus horas.">
        <ProfessionalForm key={`nuevo-${cfg.professionals.length}`} />
      </Drawer>
    </section>
  );
}

function ProfessionalForm({ professional }: { professional?: Config["professionals"][number] }) {
  return (
    <ActionForm action={saveProfessional} reset={!professional} saved={professional ? "Horario guardado." : undefined} className="flex flex-col gap-4">
      {professional && <input type="hidden" name="id" value={professional.id} />}
      <label className={label}>
        Nombre <span className={hint}>Como lo dirá el asistente, p. ej.: Dra. Carmen Ruiz</span>
        <input name="name" required maxLength={80} defaultValue={professional?.name} className={input} />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium text-stone-700">Horario semanal</span>
        <HoursEditor hours={professional?.weeklyHours ?? []} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 pt-4">
        <label className="flex items-center gap-2.5 text-sm text-stone-700">
          <input name="active" type="checkbox" defaultChecked={professional?.active ?? true} className={toggle} />
          Recibe citas
        </label>
        <button type="submit" className={btn}>
          {professional ? "Guardar" : "Añadir profesional"}
        </button>
      </div>
    </ActionForm>
  );
}
