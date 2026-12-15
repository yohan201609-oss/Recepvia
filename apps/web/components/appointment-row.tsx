import { cancelAppointment, setOutcome } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { badge, btnDanger, btnGhost, STATUS_STYLE } from "@/components/ui";
import type { Agenda } from "@/lib/api";
import { SOURCE_LABEL, STATUS_LABEL, time } from "@/lib/format";

type Appt = Agenda["appointments"][number];

/** Una cita con su estado y las acciones que tienen sentido según la hora y el estado. */
export function AppointmentRow({ a, tz, now, showProfessional = false }: { a: Appt; tz: string; now: number; showProfessional?: boolean }) {
  const active = a.status === "BOOKED" || a.status === "CONFIRMED";
  const started = Date.parse(a.startsAt) <= now;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <span className="w-44 shrink-0 whitespace-nowrap text-sm tabular-nums text-zinc-900">
        {time(a.startsAt, tz)} – {time(a.endsAt, tz)}
      </span>
      <div className="min-w-48 flex-1">
        <p className="text-sm font-medium text-zinc-900">{a.patient.name ?? "Sin nombre"}</p>
        <p className="text-xs text-zinc-500">
          {a.service.name}
          {showProfessional && ` · ${a.professional.name}`} · {a.patient.phone} · {SOURCE_LABEL[a.source]}
        </p>
      </div>
      <span className={`${badge} ${STATUS_STYLE[a.status]}`}>{STATUS_LABEL[a.status]}</span>
      <div className="flex gap-2">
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
      </div>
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
