import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { saveProfessional, saveService, updateClinic } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Loading } from "@/components/loading";
import { btn, btnGhost, card, h1, h2, input, label, muted } from "@/components/ui";
import { api, type Config, type Me, type WeeklyHours } from "@/lib/api";
import { WEEKDAYS } from "@/lib/format";

export const metadata: Metadata = { title: "Configuración · Recepvia" };

export default function ConfigPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  const [me, cfg] = await Promise.all([api<Me>("/auth/me"), api<Config>("/dashboard/config")]);
  return (
    <div className="flex flex-col gap-8">
      <h1 className={h1}>Configuración</h1>
      <ClinicForm clinic={cfg.clinic} />

      <section className="flex flex-col gap-3" aria-labelledby="servicios">
        <h2 id="servicios" className="text-lg font-semibold">
          Servicios
        </h2>
        <p className={muted}>El asistente solo ofrece los servicios activos, con su duración y el precio publicado.</p>
        {cfg.services.map((s) => (
          <ServiceForm key={s.id} service={s} professionals={cfg.professionals} />
        ))}
        <ServiceForm professionals={cfg.professionals} />
      </section>

      <section className="flex flex-col gap-3" aria-labelledby="profesionales">
        <h2 id="profesionales" className="text-lg font-semibold">
          Profesionales y horarios
        </h2>
        <p className={muted}>Un día por línea, con tramos como 08:00-12:00, 14:00-18:00. Vacío = no trabaja ese día.</p>
        {cfg.professionals.map((p) => (
          <ProfessionalForm key={p.id} professional={p} />
        ))}
        <ProfessionalForm />
      </section>

      {me.role === "ADMIN" && (
        <section className={`${card} flex flex-wrap items-center justify-between gap-3`} aria-labelledby="privacidad">
          <div>
            <h2 id="privacidad" className={h2}>
              Datos de un paciente
            </h2>
            <p className={muted}>Descarga una copia o borra los datos de un paciente cuando lo pida.</p>
          </div>
          <Link href="/configuracion/pacientes" className={btnGhost}>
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
    <section className={card} aria-labelledby="clinica">
      <h2 id="clinica" className={h2}>
        Datos de la clínica
      </h2>
      <ActionForm action={updateClinic} className="mt-3 grid gap-3 md:grid-cols-2">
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
          <span className="text-xs font-normal text-zinc-500">
            Una por línea como tema: texto (por ejemplo horario, pagos, seguros, telefono). El asistente solo responde con esto.
          </span>
          <textarea name="faq" rows={6} defaultValue={faq} className={`${input} font-mono text-xs`} />
        </label>
        <div className="md:col-span-2">
          <button type="submit" className={btn}>
            Guardar
          </button>
        </div>
      </ActionForm>
    </section>
  );
}

function ServiceForm({ service, professionals }: { service?: Config["services"][number]; professionals: Config["professionals"] }) {
  return (
    <ActionForm action={saveService} reset={!service} className={`${card} grid gap-3 md:grid-cols-[2fr_1fr_1.5fr_auto]`}>
      {service && <input type="hidden" name="id" value={service.id} />}
      <label className={label}>
        {service ? "Servicio" : "Nuevo servicio"}
        <input name="name" required maxLength={80} defaultValue={service?.name} className={input} />
      </label>
      <label className={label}>
        Duración (min)
        <input name="durationMinutes" type="number" required min={5} max={480} step={5} defaultValue={service?.durationMinutes ?? 30} className={input} />
      </label>
      <label className={label}>
        Precio publicado
        <input name="priceText" maxLength={60} placeholder="Desde RD$1,500" defaultValue={service?.priceText ?? ""} className={input} />
      </label>
      <label className="flex items-center gap-2 self-end pb-2 text-sm text-zinc-700">
        <input name="active" type="checkbox" defaultChecked={service?.active ?? true} /> Activo
      </label>
      <fieldset className="md:col-span-3">
        <legend className="text-sm font-medium text-zinc-700">Lo hacen</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {professionals.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm text-zinc-700">
              <input type="checkbox" name="professionalIds" value={p.id} defaultChecked={service?.professionalIds.includes(p.id)} /> {p.name}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="self-end">
        <button type="submit" className={btn}>
          {service ? "Guardar" : "Añadir"}
        </button>
      </div>
    </ActionForm>
  );
}

/** "08:00-12:00, 14:00-18:00" para un día. */
const dayText = (hours: WeeklyHours, weekday: number) =>
  hours
    .filter((h) => h.weekday === weekday)
    .sort((a, b) => a.start.localeCompare(b.start))
    .map((h) => `${h.start}-${h.end}`)
    .join(", ");

const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // lunes primero

function ProfessionalForm({ professional }: { professional?: Config["professionals"][number] }) {
  const hours = professional?.weeklyHours ?? [];
  return (
    <ActionForm action={saveProfessional} reset={!professional} className={`${card} grid gap-3 md:grid-cols-[1fr_auto]`}>
      {professional && <input type="hidden" name="id" value={professional.id} />}
      <label className={label}>
        {professional ? "Profesional" : "Nuevo profesional"}
        <input name="name" required maxLength={80} defaultValue={professional?.name} className={input} />
      </label>
      <label className="flex items-center gap-2 self-end pb-2 text-sm text-zinc-700">
        <input name="active" type="checkbox" defaultChecked={professional?.active ?? true} /> Activo
      </label>
      <div className="grid gap-2 sm:grid-cols-2 md:col-span-2 lg:grid-cols-4">
        {WEEK_ORDER.map((wd) => (
          <label key={wd} className={label}>
            {WEEKDAYS[wd]}
            <input name={`h${wd}`} defaultValue={dayText(hours, wd)} placeholder="—" className={`${input} font-mono text-xs`} />
          </label>
        ))}
      </div>
      <div>
        <button type="submit" className={btn}>
          {professional ? "Guardar" : "Añadir"}
        </button>
      </div>
    </ActionForm>
  );
}
