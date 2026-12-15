import { cancelAppointment, setOutcome } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { badge, btnDanger, btnGhost, STATUS_BAR, STATUS_STYLE } from "@/components/ui";
import type { Agenda } from "@/lib/api";
import { phone, SOURCE_LABEL, STATUS_LABEL, time } from "@/lib/format";

type Appt = Agenda["appointments"][number];

/** Una cita con su estado y las acciones que tienen sentido según la hora y el estado. */
export function AppointmentRow({ a, tz, now, showProfessional = false }: { a: Appt; tz: string; now: number; showProfessional?: boolean }) {
  const active = a.status === "BOOKED" || a.status === "CONFIRMED";
  const started = Date.parse(a.startsAt) <= now;
  const live = started && Date.parse(a.endsAt) > now && active;
  return (
    <li id={`cita-${a.id}`} className={`relative flex scroll-mt-24 flex-wrap items-center gap-x-4 gap-y-2 py-3 pr-1 pl-4 ${a.status === "CANCELLED" ? "opacity-60" : ""}`}>
      <span aria-hidden="true" className={`absolute inset-y-2.5 left-0 w-1 rounded-full ${STATUS_BAR[a.status]}`} />
      <div className="w-24 shrink-0 tabular-nums">
        <p className="text-sm font-semibold text-stone-950">{time(a.startsAt, tz)}</p>
        <p className="text-xs text-stone-500">hasta {time(a.endsAt, tz)}</p>
      </div>
      <div className="min-w-48 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium text-stone-950">
          {a.patient.name ?? "Sin nombre"}
          {live && <span className="rounded-full bg-teal-600 px-1.5 py-px text-[10px] font-semibold tracking-wide text-white uppercase">Ahora</span>}
        </p>
        <p className="text-xs text-stone-500">
          {a.service.name}
          {showProfessional && ` · ${a.professional.name}`} · {phone(a.patient.phone)} · {SOURCE_LABEL[a.source]}
        </p>
      </div>
      <span className={`${badge} ${STATUS_STYLE[a.status]}`}>{STATUS_LABEL[a.status]}</span>
      {started && a.status !== "CANCELLED" && (
        <ActionForm action={setOutcome} className="flex flex-wrap gap-2">
          <input type="hidden" name="id" value={a.id} />
          {a.status !== "COMPLETED" && (
            <button name="status" value="COMPLETED" className={btnGhost}>
              Completada
            </button>
          )}
          {a.status !== "NO_SHOW" && (
            <button name="status" value="NO_SHOW" className={btnGhost}>
              No vino
            </button>
          )}
        </ActionForm>
      )}
      {/* Siempre montado: tras cancelar, la fila se vuelve a pintar y el aviso de si se informó al paciente no debe perderse. */}
      <ActionForm
        action={cancelAppointment}
        className="contents"
        confirm={`¿Cancelar la cita de ${a.patient.name ?? a.patient.phone}? Se le avisará por WhatsApp si es posible y el hueco se ofrecerá a la lista de espera.`}
      >
        {active && (
          <>
            <input type="hidden" name="id" value={a.id} />
            <button className={btnDanger}>Cancelar</button>
          </>
        )}
      </ActionForm>
    </li>
  );
}
