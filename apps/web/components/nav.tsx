"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

const LINKS = [
  { href: "/", label: "Hoy" },
  { href: "/agenda", label: "Agenda" },
  { href: "/conversaciones", label: "Conversaciones" },
  { href: "/configuracion", label: "Configuración" },
  { href: "/resultados", label: "Resultados" },
] as const;

const REFRESH_MS = 20_000;

/**
 * Sección actual resaltada, aviso de conversaciones pendientes (también en el título de la pestaña) y refresco
 * periódico de la página: recepción deja el panel abierto y tiene que ver lo nuevo sin recargar.
 * Va dentro de <Suspense>: la ruta solo se conoce al pedir la página.
 */
export function Nav({ pending }: { pending: number }) {
  const path = usePathname();
  const router = useRouter();

  useEffect(() => {
    // ponytail: sondeo cada 20 s; pasar a eventos (SSE) si el número de clínicas lo hace caro.
    const refresh = () => document.visibilityState === "visible" && router.refresh();
    const id = setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);

  useEffect(() => {
    // Next pone el título de cada página al navegar, a veces después de este efecto: se reaplica cuando cambia.
    const apply = () => {
      // trim: el navegador recorta el título, y compararlo sin recortar lo reescribiría sin fin.
      const base = document.title.replace(/^\(\d+\)\s*/, "");
      const title = (pending ? `(${pending}) ${base}` : base).trim();
      if (document.title !== title) document.title = title;
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [pending]);

  return <NavLinks path={path} pending={pending} />;
}

/** Los mismos enlaces sin resaltar, para el fallback mientras llega la ruta. */
export function NavLinks({ path, pending = 0 }: { path: string; pending?: number }) {
  return (
    <nav aria-label="Secciones" className="flex flex-wrap gap-1">
      {LINKS.map(({ href, label }) => {
        const active = href === "/" ? path === "/" : !!path && path.startsWith(href);
        const count = href === "/conversaciones" ? pending : 0;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm ${active ? "bg-teal-50 font-medium text-teal-800" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"}`}
          >
            {label}
            {count > 0 && (
              <span className="rounded-full bg-red-600 px-1.5 text-xs font-semibold leading-5 text-white">
                {count}
                <span className="sr-only"> {count === 1 ? "espera" : "esperan"} a alguien del equipo</span>
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
