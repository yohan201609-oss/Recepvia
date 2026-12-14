import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { reply, setMode } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Loading } from "@/components/loading";
import { btn, btnGhost, card, h1, h2, input, muted } from "@/components/ui";
import { api, type ConversationThread, type Me } from "@/lib/api";
import { dateTime, STATUS_LABEL } from "@/lib/format";

export const metadata: Metadata = { title: "Conversación · Recepvia" };

export default function ConversationPage({ params }: PageProps<"/conversaciones/[id]">) {
  return (
    <Suspense fallback={<Loading />}>
      <Thread params={params} />
    </Suspense>
  );
}

async function Thread({ params }: Pick<PageProps<"/conversaciones/[id]">, "params">) {
  const { id } = await params;
  const [me, c] = await Promise.all([api<Me>("/auth/me"), api<ConversationThread>(`/dashboard/conversations/${encodeURIComponent(id)}`)]);
  const tz = me.timezone;
  const human = c.mode === "HUMAN";

  return (
    <div className="flex flex-col gap-4">
      <Link href="/conversaciones" className="text-sm text-zinc-500 hover:text-zinc-800">
        ← Conversaciones
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className={h1}>{c.patient.name ?? c.patient.phone}</h1>
          <p className={muted}>
            {c.patient.phone}
            {c.patient.optOutAt && " · No recibe recordatorios (BAJA)"}
          </p>
        </div>
        <ActionForm action={setMode} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="mode" value={human ? "AGENT" : "HUMAN"} />
          <span className="text-sm text-zinc-600">{human ? "La lleva el equipo." : "La lleva el asistente."}</span>
          <button className={human ? btnGhost : btn}>{human ? "Devolver al asistente" : "Tomar control"}</button>
        </ActionForm>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_18rem]">
        <section className={`${card} flex flex-col gap-3`} aria-label="Mensajes">
          <ol className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
            {c.messages.map((m) => (
              <li key={m.id} className={`max-w-[80%] rounded-lg px-3 py-2 text-sm ${m.direction === "IN" ? "self-start bg-zinc-100 text-zinc-900" : "self-end bg-teal-700 text-white"}`}>
                <p className="whitespace-pre-wrap break-words">{m.type === "template" ? `Plantilla ${m.body}` : m.body}</p>
                <p className={`mt-1 text-[11px] ${m.direction === "IN" ? "text-zinc-500" : "text-teal-100"}`}>{dateTime(m.createdAt, tz)}</p>
              </li>
            ))}
          </ol>
          {c.windowOpen ? (
            <ActionForm action={reply} reset className="flex flex-wrap gap-2 border-t border-zinc-100 pt-3">
              <input type="hidden" name="id" value={c.id} />
              <label htmlFor="text" className="sr-only">
                Respuesta
              </label>
              <textarea id="text" name="text" required rows={2} maxLength={4096} placeholder="Escribe una respuesta…" className={`${input} min-w-0 flex-1`} />
              <button type="submit" className={`${btn} self-end`}>
                Enviar
              </button>
            </ActionForm>
          ) : (
            <p className="border-t border-zinc-100 pt-3 text-sm text-zinc-500">
              Pasaron más de 24 h desde el último mensaje del paciente: WhatsApp no permite escribirle texto libre hasta que vuelva a escribir.
            </p>
          )}
          {c.windowOpen && !human && <p className="text-xs text-zinc-500">Al responder, el equipo toma el control y el asistente deja de contestar.</p>}
        </section>

        <aside className={card} aria-labelledby="proximas">
          <h2 id="proximas" className={h2}>
            Próximas citas
          </h2>
          {c.upcoming.length ? (
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {c.upcoming.map((a) => (
                <li key={a.id}>
                  <p className="font-medium text-zinc-900 first-letter:uppercase">{dateTime(a.startsAt, tz)}</p>
                  <p className="text-xs text-zinc-500">
                    {a.service} · {a.professional} · {STATUS_LABEL[a.status]}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p className={`${muted} mt-2`}>Ninguna.</p>
          )}
          {me.role === "ADMIN" && (
            <Link href={`/configuracion/pacientes/${c.patientId}`} className="mt-4 block text-xs text-zinc-500 underline underline-offset-2 hover:text-zinc-800">
              Exportar o borrar sus datos
            </Link>
          )}
        </aside>
      </div>
    </div>
  );
}
