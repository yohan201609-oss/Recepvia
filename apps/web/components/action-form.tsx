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
}: {
  action: Action;
  children: ReactNode;
  className?: string;
  reset?: boolean;
  confirm?: string;
}) {
  const ref = useRef<HTMLFormElement>(null);
  const [state, dispatch, pending] = useActionState<FormState, FormData>(async (prev, fd) => {
    const next = await action(prev, fd);
    if (reset && next?.ok) ref.current?.reset();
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
        <p role="alert" className="col-span-full basis-full text-sm text-red-700">
          {state.error}
        </p>
      )}
      {state?.notice && (
        <p role="status" className="col-span-full basis-full text-sm text-zinc-700">
          {state.notice}
        </p>
      )}
    </form>
  );
}
