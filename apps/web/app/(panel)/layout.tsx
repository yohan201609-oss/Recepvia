import { Logo } from "@/components/logo";
import { unstable_rethrow } from "next/navigation";
import Link from "next/link";
import { Suspense } from "react";
import { logout } from "@/app/actions";
import { Icon } from "@/components/icons";
import { Nav, NavLinks } from "@/components/nav";
import { initials } from "@/components/ui";
import { api, type Me } from "@/lib/api";

/**
 * El encabezado no debe tumbar el panel si la API falla un momento: el error.tsx del panel no cubre su propio
 * layout, así que un fallo aquí dejaría la página en blanco. La redirección a /login (sesión vencida) sí sigue.
 */
async function orNull<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch (e) {
    unstable_rethrow(e);
    return null;
  }
}

/** El menú con cuántas conversaciones esperan a alguien del equipo. */
async function PanelNav() {
  const pending = await orNull(api<{ conversations: number }>("/dashboard/pending"));
  return <Nav pending={pending?.conversations ?? 0} />;
}

async function ClinicName() {
  const me = await orNull(api<Me>("/auth/me"));
  if (!me) return null;
  return (
    <Link href="/cuenta" title="Mi cuenta" className="-m-1.5 flex min-w-0 items-center gap-2.5 rounded-lg p-1.5 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-amber-300">
      <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-amber-200 text-xs font-semibold text-amber-950">
        {initials(me.clinicName)}
      </span>
      <div className="min-w-0 leading-tight">
        <p className="truncate text-sm font-medium text-white">{me.clinicName}</p>
        <p className="truncate text-xs text-teal-200/70">{me.email}</p>
      </div>
    </Link>
  );
}

function LogoutButton() {
  return (
    <form action={logout}>
      <button
        type="submit"
        title="Salir"
        className="flex items-center gap-2 rounded-lg p-2 text-sm text-teal-200/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-amber-300"
      >
        <Icon name="logout" className="size-4.5" />
        <span className="lg:sr-only">Salir</span>
      </button>
    </form>
  );
}

export default function PanelLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <header className="sticky top-0 z-20 bg-gradient-to-b from-teal-900 to-teal-950 text-white shadow-lg lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-64 lg:flex-col">
        <div className="flex items-center justify-between gap-3 px-4 pt-3 lg:px-5 lg:pt-5 lg:pb-6">
          <Logo inverse />
          <div className="flex items-center gap-1 lg:hidden">
            <Link href="/cuenta" title="Mi cuenta" className="rounded-lg p-2 text-teal-200/80 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-amber-300">
              <Icon name="user" className="size-4.5" />
              <span className="sr-only">Mi cuenta</span>
            </Link>
            <LogoutButton />
          </div>
        </div>
        <div className="px-3 pt-2 pb-2 lg:flex-1 lg:pt-0">
          <Suspense fallback={<NavLinks path="" />}>
            <PanelNav />
          </Suspense>
        </div>
        <div className="hidden items-center justify-between gap-2 border-t border-white/10 p-3 lg:flex">
          <Suspense fallback={null}>
            <ClinicName />
          </Suspense>
          <LogoutButton />
        </div>
      </header>
      <main className="w-full flex-1 lg:pl-64">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}
