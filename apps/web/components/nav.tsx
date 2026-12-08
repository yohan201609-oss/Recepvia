"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Hoy" },
  { href: "/agenda", label: "Agenda" },
  { href: "/conversaciones", label: "Conversaciones" },
  { href: "/configuracion", label: "Configuración" },
  { href: "/resultados", label: "Resultados" },
] as const;

/** Sección actual resaltada. Va dentro de <Suspense>: la ruta solo se conoce al pedir la página. */
export function Nav() {
  return <NavLinks path={usePathname()} />;
}

/** Los mismos enlaces sin resaltar, para el fallback mientras llega la ruta. */
export function NavLinks({ path }: { path: string }) {
  return (
    <nav aria-label="Secciones" className="flex flex-wrap gap-1">
      {LINKS.map(({ href, label }) => {
        const active = href === "/" ? path === "/" : !!path && path.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`rounded-md px-2.5 py-1.5 text-sm ${active ? "bg-teal-50 font-medium text-teal-800" : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"}`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
