// Piezas de maquetación comunes a todas las secciones.
import type { ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { h1, muted } from "@/components/ui";

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className={h1}>{title}</h1>
        {subtitle && <p className={`${muted} mt-1 first-letter:uppercase`}>{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * Panel lateral con el popover nativo del navegador: se abre con <button popoverTarget={id}>, se cierra con Esc,
 * clic fuera o la X, sin JavaScript propio. ActionForm lo cierra al guardar bien.
 */
export function Drawer({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <div id={id} popover="auto" aria-labelledby={`${id}-t`} className="drawer w-full max-w-md overflow-y-auto border-l border-stone-200 bg-white p-0 shadow-2xl">
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-stone-100 bg-white px-6 py-5">
        <div>
          <h2 id={`${id}-t`} className="text-lg font-semibold text-stone-950">
            {title}
          </h2>
          {description && <p className={`${muted} mt-0.5`}>{description}</p>}
        </div>
        <button
          type="button"
          popoverTarget={id}
          popoverTargetAction="hide"
          className="rounded-lg p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900 focus-visible:outline-2 focus-visible:outline-teal-700"
        >
          <Icon name="close" />
          <span className="sr-only">Cerrar</span>
        </button>
      </div>
      <div className="px-6 py-5">{children}</div>
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
      <span className="grid size-11 place-items-center rounded-full bg-stone-100 text-stone-500">
        <Icon name={icon} />
      </span>
      <p className="text-sm font-medium text-stone-800">{title}</p>
      {children && <div className={`${muted} max-w-sm`}>{children}</div>}
    </div>
  );
}

/** Cifra destacada. `tone` colorea el icono; `delta` es la comparación con el periodo anterior. */
export function Stat({
  label,
  value,
  icon,
  tone = "zinc",
  foot,
}: {
  label: string;
  value: ReactNode;
  icon?: IconName;
  tone?: "zinc" | "teal" | "emerald" | "sky" | "amber" | "red";
  foot?: ReactNode;
}) {
  // Icono y un velo del mismo tono en la esquina: da color sin teñir la cifra, que sigue en tinta de texto.
  const tones = {
    zinc: ["bg-stone-100 text-stone-600", "from-stone-100/70"],
    teal: ["bg-teal-100 text-teal-700", "from-teal-50"],
    emerald: ["bg-emerald-100 text-emerald-700", "from-emerald-50"],
    sky: ["bg-sky-100 text-sky-700", "from-sky-50"],
    amber: ["bg-amber-100 text-amber-700", "from-amber-50"],
    red: ["bg-red-100 text-red-700", "from-red-50"],
  };
  const [iconTone, wash] = tones[tone];
  return (
    <div className={`flex flex-col gap-3 rounded-xl border border-stone-200/80 bg-gradient-to-br ${wash} via-white to-white p-5 shadow-xs`}>
      <div className="flex items-start justify-between gap-3">
        <dt className="text-sm font-medium text-stone-600">{label}</dt>
        {icon && (
          <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${iconTone}`}>
            <Icon name={icon} className="size-5" />
          </span>
        )}
      </div>
      <dd className="text-3xl font-semibold tracking-tight tabular-nums text-stone-950">{value}</dd>
      {foot && <dd className="-mt-1 text-xs text-stone-500">{foot}</dd>}
    </div>
  );
}
