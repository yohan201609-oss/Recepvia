// Clases de Tailwind compartidas: un solo lugar para el aspecto de botones, campos y tarjetas.
export const input =
  "rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20 disabled:opacity-60";
export const label = "flex flex-col gap-1 text-sm font-medium text-zinc-700";
export const btn =
  "inline-flex items-center justify-center rounded-md bg-teal-700 px-3 py-2 text-sm font-medium text-white hover:bg-teal-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-60";
export const btnGhost =
  "inline-flex items-center justify-center rounded-md border border-zinc-300 bg-white px-2.5 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-teal-700 disabled:opacity-60";
export const btnDanger =
  "inline-flex items-center justify-center rounded-md border border-red-200 bg-white px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 focus-visible:outline-2 focus-visible:outline-red-700 disabled:opacity-60";
export const card = "rounded-lg border border-zinc-200 bg-white p-4";
export const h1 = "text-2xl font-semibold tracking-tight text-zinc-900";
export const h2 = "text-base font-semibold text-zinc-900";
export const muted = "text-sm text-zinc-500";

export const STATUS_STYLE = {
  BOOKED: "bg-sky-50 text-sky-800 ring-sky-200",
  CONFIRMED: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  CANCELLED: "bg-zinc-100 text-zinc-500 ring-zinc-200 line-through",
  NO_SHOW: "bg-amber-50 text-amber-800 ring-amber-200",
  COMPLETED: "bg-zinc-50 text-zinc-700 ring-zinc-200",
} as const;
export const badge = "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset";
