import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { erasePatient } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Loading } from "@/components/loading";
import { btn, btnDanger, card, h1, h2, input, label, muted } from "@/components/ui";
import { api, ApiError, type PatientExport } from "@/lib/api";

export const metadata: Metadata = { title: "Datos de un paciente · Recepvia" };

export default function PatientDataPage({ params }: PageProps<"/configuracion/pacientes/[id]">) {
  return (
    <div className="flex flex-col gap-4">
      <Link href="/configuracion/pacientes" className="text-sm text-stone-500 hover:text-stone-800">
        ← Buscar otro paciente
      </Link>
      <Suspense fallback={<Loading />}>
        <PatientData params={params} />
      </Suspense>
    </div>
  );
}

async function PatientData({ params }: Pick<PageProps<"/configuracion/pacientes/[id]">, "params">) {
  const { id } = await params;
  const path = encodeURIComponent(id);
  let data: PatientExport;
  try {
    data = await api<PatientExport>(`/dashboard/patients/${path}`);
  } catch (e) {
    if (e instanceof ApiError) return <p role="alert" className="text-sm text-red-700">{e.message}</p>;
    throw e;
  }
  const { paciente, citas, mensajes, listaDeEspera } = data;
  return (
    <>
      <div>
        <h1 className={h1}>{paciente.nombre ?? paciente.telefono}</h1>
        <p className={muted}>
          {paciente.telefono} · Citas: {citas.length} · Mensajes: {mensajes.length} · En lista de espera: {listaDeEspera.length}
        </p>
      </div>

      <section className={`${card} flex flex-col items-start gap-3`} aria-labelledby="copia">
        <h2 id="copia" className={h2}>
          Copia de sus datos
        </h2>
        <p className={muted}>Un archivo de texto con sus citas, mensajes y datos de contacto, para entregárselo al paciente.</p>
        {/* <a> y no <Link>: es una descarga, no debe precargarse. */}
        <a href={`/configuracion/pacientes/${path}/exportar`} download className={btn}>
          Descargar copia
        </a>
      </section>

      <section className={`${card} flex flex-col gap-3`} aria-labelledby="borrar">
        <h2 id="borrar" className={h2}>
          Borrar sus datos
        </h2>
        <p className={muted}>
          Se borran su nombre, teléfono, conversación y todas sus citas, también de los resultados del mes. Las citas futuras se cancelan y el hueco queda libre.
          No se puede deshacer, y al paciente no se le avisa.
        </p>
        <ActionForm action={erasePatient} className="flex flex-wrap items-end gap-3">
          <input type="hidden" name="id" value={id} />
          <label className={label}>
            Escribe BORRAR para confirmar
            <input name="confirm" required pattern="BORRAR" title="Escribe BORRAR en mayúsculas" autoComplete="off" className={input} />
          </label>
          <button type="submit" className={btnDanger}>
            Borrar para siempre
          </button>
        </ActionForm>
      </section>
    </>
  );
}
