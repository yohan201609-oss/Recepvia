import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { saveProfessional, saveService, updateClinic } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { HoursEditor } from "@/components/hours-editor";
import { Icon, type IconName } from "@/components/icons";
import { Loading } from "@/components/loading";
import { PageHeader } from "@/components/page";
import { btn, btnSecondary, card, h2, hint, initials, input, label, muted, proColor } from "@/components/ui";
import { api, type Config, type Me } from "@/lib/api";

export const metadata: Metadata = { title: "Configuración · Recepvia" };

const TABS: { id: string; label: string; icon: IconName; admin?: boolean }[] = [
  { id: "clinica", label: "Clínica", icon: "today" },
  { id: "servicios", label: "Servicios", icon: "check" },
  { id: "profesionales", label: "Profesionales y horarios", icon: "user" },
  { id: "privacidad", label: "Datos de pacientes", icon: "shield", admin: true },
];

export default function ConfigPage({ searchParams }: PageProps<"/configuracion">) {
  return (
    <Suspense fallback={<Loading />}>
      <Settings searchParams={searchParams} />
    </Suspense>
  );
}

async function Settings({ searchParams }: Pick<PageProps<"/configuracion">, "searchParams">) {
  const [me, cfg, { seccion }] = await Promise.all([api<Me>("/auth/me"), api<Config>("/dashboard/config"), searchParams]);
  const tabs = TABS.filter((t) => !t.admin || me.role === "ADMIN");
  const tab = tabs.find((t) => t.id === seccion)?.id ?? "clinica";

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Configuración" subtitle="Lo que el asistente sabe de la clínica y cuándo puede agendar." />

      <nav aria-label="Apartados" className="-mx-1 flex gap-1 overflow-x-auto border-b border-stone-200 px-1">
        {tabs.map((t) => (
          <Link
            key={t.id}
            href={`/configuracion?seccion=${t.id}`}
            scroll={false}
            aria-current={t.id === tab ? "page" : undefined}
            className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm ${t.id === tab ? "border-teal-700 font-medium text-teal-900" : "border-transparent text-stone-600 hover:border-stone-300 hover:text-stone-900"}`}
          >
            <Icon name={t.icon} className="size-4" />
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "clinica" && <ClinicForm clinic={cfg.clinic} />}

      {tab === "servicios" && (
        <section className="flex flex-col gap-3" aria-label="Servicios">
          <p className={muted}>El asistente solo ofrece los servicios activos, con su duración y el precio publicado.</p>
          {cfg.services.map((s) => (
            <ServiceForm key={s.id} service={s} professionals={cfg.professionals} />
          ))}
          <ServiceForm professionals={cfg.professionals} />
        </section>
      )}

      {tab === "profesionales" && (
        <section className="flex flex-col gap-4" aria-label="Profesionales y horarios">
          <p className={muted}>El asistente solo ofrece horas dentro de estos tramos. Para vacaciones o un día libre, usa «Bloquear» en la Agenda.</p>
          {cfg.professionals.map((p, i) => (
            <ProfessionalForm key={p.id} professional={p} index={i} />
          ))}
          <ProfessionalForm key={`nuevo-${cfg.professionals.length}`} index={cfg.professionals.length} />
        </section>
      )}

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
              <p className={muted}>Descarga una copia o borra los datos de un paciente cuando lo pida (Ley 172-13).</p>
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

function ClinicForm({ clinic }: { clinic: Config["clinic"] }) {
  const faq = Object.entries(clinic.faq ?? {})
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  return (
    <ActionForm action={updateClinic} saved="Cambios guardados." className={`${card} grid gap-5 md:grid-cols-2`}>
      <div className="md:col-span-2">
        <h2 className={h2}>Datos de la clínica</h2>
        <p className={muted}>El asistente los usa para responder dónde están y cómo llegar.</p>
      </div>
      <label className={label}>
        Nombre
        <input name="name" required maxLength={120} defaultValue={clinic.name} className={input} />
      </label>
      <label className={label}>
        Dirección
        <input name="address" maxLength={200} defaultValue={clinic.address ?? ""} className={input} />
      </label>
      <label className={`${label} md:col-span-2`}>
        Enlace de Google Maps
        <input name="mapsUrl" type="url" maxLength={500} placeholder="https://maps.google.com/…" defaultValue={clinic.mapsUrl ?? ""} className={input} />
      </label>
      <label className={`${label} md:col-span-2`}>
        Preguntas frecuentes
        <span className={hint}>
          Una por línea, con el tema y dos puntos: <code className="rounded bg-stone-100 px-1 text-stone-700">pagos: Efectivo, tarjeta y transferencia.</code> El asistente
          solo responde con esto; lo que no esté aquí lo pasa al equipo.
        </span>
        <textarea name="faq" rows={7} defaultValue={faq} className={`${input} font-mono text-[13px] leading-relaxed`} />
      </label>
      <div className="flex justify-end border-t border-stone-100 pt-4 md:col-span-2">
        <button type="submit" className={btn}>
          Guardar cambios
        </button>
      </div>
    </ActionForm>
  );
}

function ServiceForm({ service, professionals }: { service?: Config["services"][number]; professionals: Config["professionals"] }) {
  return (
    <ActionForm
      action={saveService}
      reset={!service}
      saved={service ? "Guardado." : "Servicio añadido."}
      className={`${card} grid gap-4 md:grid-cols-[2fr_1fr_1.5fr] ${service ? "" : "border-dashed bg-stone-50/60 shadow-none"} ${service && !service.active ? "opacity-70" : ""}`}
    >
      {service && <input type="hidden" name="id" value={service.id} />}
      {!service && <p className="text-sm font-semibold text-stone-900 md:col-span-3">Añadir un servicio</p>}
      <label className={label}>
        Servicio
        <input name="name" required maxLength={80} defaultValue={service?.name} placeholder={service ? undefined : "Ej.: Ortodoncia"} className={input} />
      </label>
      <label className={label}>
        Duración (min)
        <input name="durationMinutes" type="number" required min={5} max={480} step={5} defaultValue={service?.durationMinutes ?? 30} className={input} />
      </label>
      <label className={label}>
        Precio publicado
        <input name="priceText" maxLength={60} placeholder="Desde RD$1,500" defaultValue={service?.priceText ?? ""} className={input} />
      </label>
      <fieldset className="md:col-span-3">
        <legend className="text-sm font-medium text-stone-700">Lo hacen</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {professionals.map((p) => (
            <label
              key={p.id}
              className="flex cursor-pointer items-center gap-2 rounded-full border border-stone-300 bg-white px-3 py-1 text-sm text-stone-700 has-checked:border-teal-600 has-checked:bg-teal-50 has-checked:text-teal-900"
            >
              <input type="checkbox" name="professionalIds" value={p.id} defaultChecked={service?.professionalIds.includes(p.id)} className="accent-teal-700" /> {p.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center justify-between gap-3 border-t border-stone-100 pt-4 md:col-span-3">
        <label className="flex items-center gap-2 text-sm text-stone-700">
          <input name="active" type="checkbox" defaultChecked={service?.active ?? true} className="accent-teal-700" /> Activo: el asistente lo ofrece
        </label>
        <button type="submit" className={service ? btnSecondary : btn}>
          {service ? "Guardar" : "Añadir servicio"}
        </button>
      </div>
    </ActionForm>
  );
}

function ProfessionalForm({ professional, index }: { professional?: Config["professionals"][number]; index: number }) {
  return (
    <ActionForm
      action={saveProfessional}
      reset={!professional}
      saved={professional ? "Horario guardado." : "Profesional añadido."}
      className={`${card} flex flex-col gap-4 ${professional ? "" : "border-dashed bg-stone-50/60 shadow-none"} ${professional && !professional.active ? "opacity-70" : ""}`}
    >
      {professional && <input type="hidden" name="id" value={professional.id} />}
      <div className="flex flex-wrap items-end gap-4">
        {professional ? (
          <span aria-hidden="true" className={`grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold text-white ${proColor(index).dot}`}>
            {initials(professional.name)}
          </span>
        ) : (
          <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-stone-200 text-stone-500">
            <Icon name="plus" />
          </span>
        )}
        <label className={`${label} min-w-56 flex-1`}>
          {professional ? "Nombre" : "Añadir un profesional"}
          <input name="name" required maxLength={80} defaultValue={professional?.name} placeholder={professional ? undefined : "Ej.: Dra. Carmen Ruiz"} className={input} />
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm text-stone-700">
          <input name="active" type="checkbox" defaultChecked={professional?.active ?? true} className="accent-teal-700" /> Activo
        </label>
      </div>
      <HoursEditor hours={professional?.weeklyHours ?? []} />
      <div className="flex justify-end">
        <button type="submit" className={professional ? btnSecondary : btn}>
          {professional ? "Guardar horario" : "Añadir profesional"}
        </button>
      </div>
    </ActionForm>
  );
}
