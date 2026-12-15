// Marca de Recepvia: un calendario que es a la vez una burbuja de chat, con la cita confirmada.
// Mismo dibujo que app/icon.svg (favicon); si cambias uno, cambia el otro.
// `inverse`: azulejo blanco para fondos oscuros (barra lateral, login).

export function LogoMark({ inverse = false, className = "size-8" }: { inverse?: boolean; className?: string }) {
  const tile = inverse ? "#ffffff" : "#0f766e";
  const body = inverse ? "#0f766e" : "#ffffff";
  const check = inverse ? "#ffffff" : "#0f766e";
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="15" fill={tile} />
      <path d="M18 18h28a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H29l-10 7.5V46h-1a4 4 0 0 1-4-4V22a4 4 0 0 1 4-4z" fill={body} />
      <path d="M18 18h28a4 4 0 0 1 4 4v4H14v-4a4 4 0 0 1 4-4z" fill="#fcd34d" />
      <path d="M24 12v8M40 12v8" stroke={body} strokeWidth="4.5" strokeLinecap="round" />
      <path d="M24.5 35l5 5 10-10" fill="none" stroke={check} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Marca + nombre. En fondo oscuro, `inverse`. */
export function Logo({ inverse = false }: { inverse?: boolean }) {
  return (
    <span className={`flex items-center gap-2.5 text-lg font-semibold tracking-tight ${inverse ? "text-white" : "text-stone-950"}`}>
      <LogoMark inverse={inverse} />
      <span>
        Recep<span className={inverse ? "text-amber-300" : "text-teal-700"}>via</span>
      </span>
    </span>
  );
}
