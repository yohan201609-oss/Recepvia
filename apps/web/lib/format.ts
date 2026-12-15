// Fechas siempre en la zona de la clínica (la API guarda UTC). Intl nativo, sin librerías.

const fmt = (tz: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-DO", { timeZone: tz, ...o });

/** "9:00 a. m." */
export const time = (iso: string, tz: string) => fmt(tz, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** "lunes, 7 de enero" */
export const longDay = (date: string) => fmt("UTC", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${date}T12:00:00Z`));

/** "lun 7 ene, 9:00 a. m." */
export const dateTime = (iso: string, tz: string) =>
  fmt(tz, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

/** Fecha local YYYY-MM-DD de un instante en la zona de la clínica. */
export const localDate = (d: Date | string, tz: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(d)); // en-CA = YYYY-MM-DD

/** Suma días a una fecha YYYY-MM-DD. */
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Lunes de la semana de una fecha YYYY-MM-DD. */
export function mondayOf(date: string): string {
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, wd === 0 ? -6 : 1 - wd);
}

/** "2030-03" → "marzo 2030" */
export const monthLabel = (month: string) => fmt("UTC", { month: "long", year: "numeric" }).format(new Date(`${month}-15T12:00:00Z`));

export const STATUS_LABEL = {
  BOOKED: "Agendada",
  CONFIRMED: "Confirmada",
  CANCELLED: "Cancelada",
  NO_SHOW: "No vino",
  COMPLETED: "Completada",
} as const;

export const SOURCE_LABEL = { WHATSAPP_AGENT: "WhatsApp", STAFF: "Recepción", WAITLIST: "Lista de espera" } as const;

export const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];

/** Minutos desde medianoche, en la zona de la clínica: 9:30 a. m. → 570. */
export function minutesOfDay(iso: string, tz: string): number {
  const [h, m] = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "numeric", hourCycle: "h23" })
    .format(new Date(iso))
    .split(":")
    .map(Number);
  return h * 60 + m;
}

/** "lun" y "14" para la cabecera de la semana. */
export const weekdayShort = (date: string) => fmt("UTC", { weekday: "short" }).format(new Date(`${date}T12:00:00Z`)).replace(".", "");
export const dayNumber = (date: string) => Number(date.slice(8));

/** "9:00" sin a. m./p. m., para espacios estrechos donde el contexto ya dice la franja. */
export const shortTime = (iso: string, tz: string) => time(iso, tz).replace(/\s*[ap]\.\s*m\./, "");

/** "+18095550304" → "(809) 555-0304". Otros países, tal cual. */
export const phone = (e164: string) => e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

/** "08:00" → "8:00 a. m."; "12:00" → "12:00 p. m." */
export function clock(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "a. m." : "p. m."}`;
}

const DAY_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

/** Horario semanal en una línea, juntando días seguidos iguales: "Lun–Vie 8:00 a. m.–12:00 p. m. y 2:00 p. m.–6:00 p. m. · Sáb 8:00 a. m.–12:00 p. m." */
export function hoursSummary(hours: { weekday: number; start: string; end: string }[]): string {
  const dayText = (wd: number) =>
    hours
      .filter((h) => h.weekday === wd)
      .sort((a, b) => a.start.localeCompare(b.start))
      .map((h) => `${clock(h.start)}–${clock(h.end)}`)
      .join(" y ");
  const groups: { from: number; to: number; text: string }[] = [];
  for (const wd of [1, 2, 3, 4, 5, 6, 0]) {
    const text = dayText(wd);
    const last = groups.at(-1);
    if (last && last.text === text && (last.to + 1) % 7 === wd) last.to = wd;
    else groups.push({ from: wd, to: wd, text });
  }
  const parts = groups.filter((g) => g.text).map((g) => `${DAY_SHORT[g.from]}${g.to !== g.from ? `–${DAY_SHORT[g.to]}` : ""} ${g.text}`);
  return parts.join(" · ") || "Sin horario: el asistente no le ofrecerá citas";
}
