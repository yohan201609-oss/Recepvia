/** Esqueleto mientras carga la sección: mantiene la forma de la página y no salta. */
export function Loading() {
  return (
    <div role="status" aria-label="Cargando" className="flex animate-pulse flex-col gap-6">
      <div className="flex flex-col gap-2">
        <div className="h-7 w-40 rounded-md bg-stone-200" />
        <div className="h-4 w-64 rounded-md bg-stone-200/70" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-24 rounded-xl bg-stone-200/60" />
        ))}
      </div>
      <div className="h-64 rounded-xl bg-stone-200/50" />
    </div>
  );
}
