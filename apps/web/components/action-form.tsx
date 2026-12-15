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
  const [state, dispatch, pending] = useActionState<FormState, FormData>(async (prev, fd) => {
    const next = await action(prev, fd);
    if (next?.ok) {
      if (reset) ref.current?.reset();
      // Dentro de un panel lateral (Drawer), guardar bien lo cierra.
      ref.current?.closest<HTMLElement>("[popover]")?.hidePopover();
    }
    return next;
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
        <p role="status" className="col-span-full flex items-center gap-1.5 text-sm font-medium text-emerald-700">
          ✓ {saved}
        </p>
      )}
      {state?.notice && (
        <p role="status" className="col-span-full basis-full rounded-lg bg-stone-100 px-3 py-2 text-sm text-stone-800">
          {state.notice}
        </p>
      )}
    </form>
  );
}
