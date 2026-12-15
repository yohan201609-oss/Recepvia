"use client";
import { useEffect } from "react";

/** El panel se queda abierto en recepción: si la API falla un momento, la sección se recupera sola. */
export default function PanelError({ retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    const id = setInterval(() => retry(), 20_000);
    return () => clearInterval(id);
  }, [retry]);

  return (
    <div role="alert" className="mx-auto max-w-md py-12 text-center">
      <p className="font-medium text-stone-900">No se pudo cargar esta sección.</p>
      <p className="mt-1 text-sm text-stone-500">Revisa la conexión. Se vuelve a intentar sola cada 20 segundos.</p>
      <button onClick={() => retry()} className="mt-4 rounded-md border border-stone-300 bg-white px-3 py-2 text-sm hover:bg-stone-50">
        Reintentar ahora
      </button>
    </div>
  );
}
