import { Suspense } from "react";
import { logout } from "@/app/actions";
import { Nav, NavLinks } from "@/components/nav";
import { api, type Me } from "@/lib/api";

async function ClinicName() {
  const me = await api<Me>("/auth/me");
  return (
    <span className="truncate text-sm text-zinc-600" title={me.email}>
      {me.clinicName}
    </span>
  );
}

export default function PanelLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <span className="font-semibold tracking-tight text-teal-800">Recepvia</span>
          <Suspense fallback={<NavLinks path="" />}>
            <Nav />
          </Suspense>
          <div className="ml-auto flex items-center gap-3">
            <Suspense fallback={null}>
              <ClinicName />
            </Suspense>
            <form action={logout}>
              <button type="submit" className="text-sm text-zinc-500 underline-offset-2 hover:text-zinc-800 hover:underline">
                Salir
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
    </div>
  );
}
