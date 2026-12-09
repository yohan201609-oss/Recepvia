"use client";

export default function PanelError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="mx-auto max-w-md py-12 text-center">
      <p className="font-medium text-zinc-900">No se pudo cargar esta sección.</p>
      <p className="mt-1 text-sm text-zinc-500">Revisa la conexión e inténtalo de nuevo.</p>
      <button onClick={() => retry()} className="mt-4 rounded-md border border-zinc-300 bg-white px-3 py-2 text-sm hover:bg-zinc-50">
        Reintentar
      </button>
    </div>
  );
}
