import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { findPatient } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { btn, card, h1, input, label, muted } from "@/components/ui";

export const metadata: Metadata = { title: "Datos de un paciente · Recepvia" };

export default function PatientSearchPage({ searchParams }: PageProps<"/configuracion/pacientes">) {
  return (
    <div className="flex flex-col gap-4">
      <Link href="/configuracion" className="text-sm text-stone-500 hover:text-stone-800">
        ← Configuración
      </Link>
      <div>
        <h1 className={h1}>Datos de un paciente</h1>
        <p className={muted}>Si un paciente pide una copia de sus datos o que los borres (Ley 172-13), búscalo por su teléfono.</p>
      </div>
      <Suspense fallback={null}>
        <Erased searchParams={searchParams} />
      </Suspense>
      <ActionForm action={findPatient} className={`${card} flex flex-wrap items-end gap-3`}>
        <label className={label}>
          Teléfono
          <input name="phone" type="tel" required minLength={7} maxLength={25} placeholder="809 555 1234" className={input} />
        </label>
        <button type="submit" className={btn}>
          Buscar
        </button>
      </ActionForm>
    </div>
  );
}

async function Erased({ searchParams }: Pick<PageProps<"/configuracion/pacientes">, "searchParams">) {
  if (!(await searchParams).borrado) return null;
  return (
    <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
      Los datos del paciente se borraron.
    </p>
  );
}
