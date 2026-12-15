// Clases de Tailwind compartidas: un solo lugar para el aspecto de botones, campos y tarjetas.
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";

export const input =
  "w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 shadow-xs placeholder:text-stone-500 focus:border-teal-600 focus:outline-none focus:ring-3 focus:ring-teal-600/15 disabled:bg-stone-50 disabled:opacity-70";
export const label = "flex flex-col gap-1.5 text-sm font-medium text-stone-700";
export const hint = "text-xs font-normal text-stone-500";
export const btn = `inline-flex items-center justify-center gap-2 rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-medium text-white shadow-xs hover:bg-teal-800 active:bg-teal-900 disabled:opacity-60 ${focus}`;
export const btnSecondary = `inline-flex items-center justify-center gap-2 rounded-lg border border-stone-300 bg-white px-3.5 py-2 text-sm font-medium text-stone-800 shadow-xs hover:bg-stone-50 disabled:opacity-60 ${focus}`;
export const btnGhost = `inline-flex items-center justify-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 disabled:opacity-60 ${focus}`;
export const btnDanger = `inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-red-700`;
/** Tarjeta sin relleno, para las que tienen cabecera y lista a sangre. */
export const panel = "rounded-xl border border-stone-200/80 bg-white shadow-xs";
export const card = `${panel} p-5`;
export const h1 = "text-2xl font-semibold tracking-tight text-stone-950";
export const h2 = "text-base font-semibold text-stone-900";
export const muted = "text-sm text-stone-500";
export const eyebrow = "text-xs font-medium uppercase tracking-wide text-stone-500";

export const STATUS_STYLE = {
  BOOKED: "bg-sky-50 text-sky-800 ring-sky-200",
  CONFIRMED: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  CANCELLED: "bg-stone-100 text-stone-600 ring-stone-200 line-through",
  NO_SHOW: "bg-amber-50 text-amber-800 ring-amber-200",
  COMPLETED: "bg-stone-50 text-stone-700 ring-stone-200",
} as const;
/** Barra de color a la izquierda de una cita, por estado. */
export const STATUS_BAR = {
  BOOKED: "bg-sky-500",
  CONFIRMED: "bg-emerald-500",
  CANCELLED: "bg-stone-300",
  NO_SHOW: "bg-amber-500",
  COMPLETED: "bg-stone-400",
} as const;
export const badge = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset";

/** Color por profesional (por su orden), para distinguirlos en la agenda. */
export const PRO_COLORS = [
  { block: "border-teal-600 bg-teal-50 text-teal-950", dot: "bg-teal-600" },
  { block: "border-violet-600 bg-violet-50 text-violet-950", dot: "bg-violet-600" },
  { block: "border-orange-600 bg-orange-50 text-orange-950", dot: "bg-orange-600" },
  { block: "border-sky-600 bg-sky-50 text-sky-950", dot: "bg-sky-600" },
  { block: "border-rose-600 bg-rose-50 text-rose-950", dot: "bg-rose-600" },
] as const;
export const proColor = (i: number) => PRO_COLORS[i % PRO_COLORS.length];

/** "Ana Pérez" → "AP" */
export const initials = (name: string) =>
  name
    .replace(/^(dr|dra|lic|lcda)\.?\s+/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("") || "#";

const AVATARS = [
  "bg-teal-100 text-teal-800",
  "bg-amber-100 text-amber-800",
  "bg-violet-100 text-violet-800",
  "bg-rose-100 text-rose-800",
  "bg-sky-100 text-sky-800",
  "bg-lime-100 text-lime-800",
  "bg-orange-100 text-orange-800",
];
/** Color estable por nombre (o teléfono), para que cada paciente se reconozca de un vistazo. */
export const avatarColor = (key: string) => AVATARS[[...key].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % AVATARS.length];

/** Interruptor (checkbox con aspecto de switch), sin JavaScript. */
export const toggle =
  "relative h-5 w-9 shrink-0 cursor-pointer appearance-none rounded-full bg-stone-300 transition-colors checked:bg-teal-600 before:absolute before:top-0.5 before:left-0.5 before:size-4 before:rounded-full before:bg-white before:shadow-sm before:transition-transform checked:before:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700";
