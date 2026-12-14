import { api, ApiError, type PatientExport } from "@/lib/api";

/** Descarga de los datos de un paciente. El permiso lo comprueba la API (solo administradores). */
export async function GET(_: Request, { params }: RouteContext<"/configuracion/pacientes/[id]/exportar">) {
  const { id } = await params;
  try {
    const data = await api<PatientExport>(`/dashboard/patients/${encodeURIComponent(id)}`);
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "content-disposition": 'attachment; filename="datos-paciente.txt"',
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    if (e instanceof ApiError) return new Response(e.message, { status: e.status, headers: { "content-type": "text/plain; charset=utf-8" } });
    throw e;
  }
}
