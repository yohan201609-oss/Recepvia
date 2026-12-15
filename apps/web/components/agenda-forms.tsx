"use client";
// Formularios de "Nueva cita" y "Bloquear horario", dentro de un panel lateral. Se usan en Hoy y en Agenda.
import { useState } from "react";
import { createAppointment, createTimeOff } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { btn, hint, input, label } from "@/components/ui";
import type { Agenda } from "@/lib/api";

type Lists = Pick<Agenda, "services" | "professionals">;

export function NewAppointmentForm({ services, professionals, defaultDate }: Lists & { defaultDate: string }) {
  // Solo los profesionales que hacen el servicio elegido: evita una combinación que la API rechazaría.
  const [serviceId, setServiceId] = useState(services[0]?.id ?? "");
  const allowed = services.find((s) => s.id === serviceId)?.professionalIds ?? [];
  const pros = professionals.filter((p) => allowed.includes(p.id));

  return (
    <ActionForm action={createAppointment} reset className="flex flex-col gap-4">
      <label className={label}>
        Teléfono del paciente
        <input name="phone" type="tel" required autoComplete="off" placeholder="809 555 1234" className={input} />
      </label>
      <label className={label}>
        Nombre <span className={hint}>Opcional si ya es paciente</span>
        <input name="name" autoComplete="off" className={input} />
      </label>
      <label className={label}>
        Servicio
        <select name="serviceId" required value={serviceId} onChange={(e) => setServiceId(e.target.value)} className={input}>
          {services.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {s.durationMinutes} min
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        Profesional
        <select name="professionalId" required key={serviceId} className={input}>
          {pros.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {pros.length === 0 && <span className="text-xs font-normal text-red-700">Nadie hace este servicio. Asígnalo en Configuración.</span>}
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Fecha
          <input name="date" type="date" required defaultValue={defaultDate} className={input} />
        </label>
        <label className={label}>
          Hora
          <input name="time" type="time" required step={300} className={input} />
        </label>
      </div>
      <button type="submit" className={`${btn} mt-2`} disabled={pros.length === 0}>
        Agendar cita
      </button>
    </ActionForm>
  );
}

export function NewTimeOffForm({ professionals, defaultDate }: Pick<Agenda, "professionals"> & { defaultDate: string }) {
  return (
    <ActionForm action={createTimeOff} reset className="flex flex-col gap-4">
      <label className={label}>
        Para
        <select name="professionalId" className={input}>
          <option value="">Toda la clínica</option>
          {professionals.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={label}>
          Desde
          <input name="from" type="datetime-local" required defaultValue={`${defaultDate}T12:00`} className={input} />
        </label>
        <label className={label}>
          Hasta
          <input name="to" type="datetime-local" required defaultValue={`${defaultDate}T14:00`} className={input} />
        </label>
      </div>
      <label className={label}>
        Motivo <span className={hint}>Opcional: vacaciones, reunión…</span>
        <input name="reason" className={input} />
      </label>
      <label className="flex items-start gap-2.5 rounded-lg border border-stone-200 bg-stone-50 p-3 text-sm text-stone-700">
        <input name="force" type="checkbox" className="mt-0.5 accent-teal-700" />
        <span>
          Bloquear aunque haya citas
          <span className="block text-xs text-stone-500">Las citas que caigan dentro no se cancelan solas.</span>
        </span>
      </label>
      <button type="submit" className={`${btn} mt-2`}>
        Bloquear horario
      </button>
    </ActionForm>
  );
}
