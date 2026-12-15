"use client";
// Formulario que llama a una Server Action y muestra su error. No se vacía si falla (React vacía los
// formularios tras una acción), así recepción no pierde lo escrito; si sale bien, se vacía solo si `reset`.
import { startTransition, useActionState, useRef, type ReactNode } from "react";
import type { FormState } from "@/app/actions";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

export function ActionForm({
  action,
  children,
  className,
  reset = false,
  confirm,
  saved,
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  reset?: boolean;
  confirm?: string;
  /** Texto breve que se muestra al guardar bien, cuando el cambio no se ve en otro sitio. */
  saved?: string;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState<(FormState & { n?: number }) | null, FormData>(async (prev, fd) => {
    const next = await action(prev, fd);
    if (next?.ok) {
      if (reset) ref.current?.reset();
      // Dentro de un panel lateral (Drawer), guardar bien lo cierra.
      ref.current?.closest<HTMLElement>("[popover]")?.hidePopover();
    }
    // n cambia en cada envío: vuelve a montar el aviso de guardado para que su animación empiece de nuevo.
    return next && { ...next, n: (prev?.n ?? 0) + 1 };
  }, null);

  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        startTransition(() => dispatch(fd));
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {state?.error && (
        <p role="alert" className="col-span-full basis-full rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
          {state.error}
        </p>
      )}
      {state?.ok && saved && !state.notice && (
        // Aviso flotante: en formularios largos el final queda fuera de la vista. Se desvanece solo (globals.css).
        <p
          key={state.n}
          role="status"
          className="toast fixed right-6 bottom-6 z-50 flex items-center gap-2 rounded-xl bg-stone-900 px-4 py-3 text-sm font-medium text-white shadow-xl"
        >
          <span className="grid size-5 place-items-center rounded-full bg-emerald-500 text-xs">✓</span>
          {saved}
        </p>
      )}
      {state?.notice && (
        <p role="status" className="col-span-full basis-full rounded-lg bg-stone-100 px-3 py-2 text-sm whitespace-pre-line text-stone-800">
          {state.notice}
        </p>
      )}
    </form>
  );
}
