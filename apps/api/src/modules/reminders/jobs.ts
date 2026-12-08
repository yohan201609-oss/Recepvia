// Jobs de la cola de recordatorios. Funciones puras: ids, horas de disparo y datos.

export type ReminderKind = '24h' | '2h';
export const REMINDER_KINDS: ReminderKind[] = ['24h', '2h'];
const HOURS: Record<ReminderKind, number> = { '24h': 24, '2h': 2 };

export type ReminderJob = { clinicId: string; appointmentId: string; kind: ReminderKind; startsAt: string };
export type WaitlistOfferJob = { clinicId: string; serviceId: string; professionalId: string; startsAt: string; freedByPatientId: string };
export type NoShowJob = Record<string, never>;

export const JOB = { reminder: 'reminder', waitlistOffer: 'waitlist-offer', noShow: 'no-show' } as const;
export const NO_SHOW_SCHEDULER = 'no-show-daily';

/**
 * Id estable por cita y tipo, para reemplazar o quitar el job al mover o cancelar.
 * CLAUDE.md propone "appt:{id}:24h", pero BullMQ no admite ":" en ids propios (salvo un caso heredado): usamos "_".
 */
export const reminderJobId = (appointmentId: string, kind: ReminderKind) => `appt_${appointmentId}_${kind}`;

/** Recordatorios que todavía tienen sentido: si la cita es en menos de 24 h se omite el de 24 h (y lo mismo con 2 h). */
export function planReminders(startsAt: Date, now: Date): { kind: ReminderKind; fireAt: Date; delay: number }[] {
  return REMINDER_KINDS.map((kind) => {
    const fireAt = new Date(+startsAt - HOURS[kind] * 3_600_000);
    return { kind, fireAt, delay: +fireAt - +now };
  }).filter((r) => r.delay > 0);
}

export const freedSlotJobId = (professionalId: string, startsAt: Date) => `slot_${professionalId}_${+startsAt}`;
