// Cálculo puro de disponibilidad: sin base de datos, sin Nest. Todo en UTC salvo las fechas locales de entrada.
import { fromZonedTime } from 'date-fns-tz';

/** Horario semanal de un profesional. weekday: 0 = domingo … 6 = sábado. start/end "HH:mm" en hora local, end <= "23:59". */
export type WeeklyHours = { weekday: number; start: string; end: string }[];
export type Interval = { start: Date; end: Date };

const MINUTE = 60_000;

/** Ventanas laborales (UTC) para cada fecha local YYYY-MM-DD entre fromDate y toDate, ambas inclusive. */
export function workingIntervals(hours: WeeklyHours, fromDate: string, toDate: string, tz: string): Interval[] {
  const out: Interval[] = [];
  const last = new Date(`${toDate}T00:00:00Z`);
  // Aritmética de calendario en UTC: solo recorre fechas, la conversión a instante la hace fromZonedTime.
  for (let d = new Date(`${fromDate}T00:00:00Z`); d <= last; d.setUTCDate(d.getUTCDate() + 1)) {
    const day = d.toISOString().slice(0, 10);
    for (const h of hours) {
      if (h.weekday !== d.getUTCDay()) continue;
      out.push({ start: fromZonedTime(`${day}T${h.start}:00`, tz), end: fromZonedTime(`${day}T${h.end}:00`, tz) });
    }
  }
  return out.sort((a, b) => +a.start - +b.start);
}

/** Resta intervalos ocupados (citas, bloqueos) de los libres. Intervalos semiabiertos [start, end). */
export function subtract(free: Interval[], busy: Interval[]): Interval[] {
  let result = free;
  for (const b of busy) {
    result = result.flatMap((f) => {
      if (b.end <= f.start || b.start >= f.end) return [f];
      const parts: Interval[] = [];
      if (b.start > f.start) parts.push({ start: f.start, end: b.start });
      if (b.end < f.end) parts.push({ start: b.end, end: f.end });
      return parts;
    });
  }
  return result;
}

/**
 * Inicios posibles dentro de cada intervalo libre, cada `stepMinutes` desde el inicio del intervalo
 * (así una cita puede empezar justo cuando termina la anterior). Solo inicios estrictamente posteriores a
 * `notBefore`, igual que la validación de reservas (una cita que empieza "ahora" ya no se puede agendar).
 */
export function slotStarts(free: Interval[], durationMinutes: number, stepMinutes: number, notBefore: Date): Date[] {
  const duration = durationMinutes * MINUTE;
  const step = stepMinutes * MINUTE;
  const out: Date[] = [];
  for (const f of free) {
    let t = +f.start;
    if (t <= +notBefore) t += (Math.floor((+notBefore - t) / step) + 1) * step;
    for (; t + duration <= +f.end; t += step) out.push(new Date(t));
  }
  return out;
}

/** Hasta `max` elementos repartidos por igual, incluidos el primero y el último. */
export function spread<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items;
  return Array.from({ length: max }, (_, i) => items[Math.round((i * (items.length - 1)) / (max - 1))]);
}

/** ¿Cabe [start, end) completo dentro de algún intervalo libre? */
export function fits(free: Interval[], start: Date, end: Date): boolean {
  return free.some((f) => f.start <= start && end <= f.end);
}
