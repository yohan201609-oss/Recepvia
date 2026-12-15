import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { reply, setMode } from "@/app/actions";
import { ActionForm } from "@/components/action-form";
import { Icon } from "@/components/icons";
import { Loading } from "@/components/loading";
import { avatarColor, badge, btn, btnSecondary, card, h2, initials, input, muted, panel, STATUS_STYLE } from "@/components/ui";
import { api, type ConversationThread, type Me } from "@/lib/api";
import { dateTime, localDate, longDay, phone, STATUS_LABEL, time } from "@/lib/format";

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
  const name = c.patient.name ?? phone(c.patient.phone);

  return (
    <div className="flex flex-col gap-4 lg:h-[calc(100dvh-4rem)]">
      <Link href="/conversaciones" className="flex w-fit items-center gap-1.5 text-sm text-stone-500 hover:text-stone-900">
        <Icon name="back" className="size-4" /> Conversaciones
      </Link>

      <div className={`${card} flex flex-wrap items-center gap-4`}>
        <span aria-hidden="true" className={`grid size-11 shrink-0 place-items-center rounded-full text-sm font-semibold ${avatarColor(c.patient.phone)}`}>
          {c.patient.name ? initials(c.patient.name) : <Icon name="user" />}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-lg font-semibold text-stone-950">{name}</h1>
          <p className={muted}>
            {phone(c.patient.phone)}
            {c.patient.optOutAt && " · No recibe recordatorios (BAJA)"}
          </p>
        </div>
        <ActionForm action={setMode} className="flex flex-wrap items-center gap-3">
          <input type="hidden" name="id" value={c.id} />
          <input type="hidden" name="mode" value={human ? "AGENT" : "HUMAN"} />
          <span className={`${badge} ${human ? "bg-stone-100 text-stone-700 ring-stone-200" : "bg-teal-50 text-teal-800 ring-teal-200"}`}>
            {human ? "La lleva el equipo" : "La lleva el asistente"}
          </span>
          <button className={human ? btnSecondary : btn}>{human ? "Devolver al asistente" : "Tomar control"}</button>
        </ActionForm>
      </div>

      <div className="grid gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[1fr_18rem]">
        <section className={`${panel} flex h-[70dvh] flex-col overflow-hidden lg:h-auto lg:min-h-0`} aria-label="Mensajes">
          {/* column-reverse: el navegador abre el scroll abajo, en el último mensaje, y lo mantiene ahí al llegar nuevos. */}
          <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto bg-[#efeae2] px-4 py-5">
            <ol className="flex flex-col gap-1.5">
              {c.messages.map((m, i) => {
                const day = localDate(m.createdAt, tz);
                const newDay = i === 0 || localDate(c.messages[i - 1].createdAt, tz) !== day;
                const inbound = m.direction === "IN";
                return (
                  <li key={m.id} className="flex flex-col">
                    {newDay && (
                      <span className="mx-auto my-2 rounded-md bg-white/80 px-2.5 py-1 text-xs font-medium text-stone-600 shadow-xs first-letter:uppercase">
                        {longDay(day)}
                      </span>
                    )}
                    <div
                      className={`max-w-[80%] rounded-lg px-3 py-1.5 text-sm shadow-xs ${inbound ? "self-start rounded-tl-none bg-white text-stone-900" : "self-end rounded-tr-none bg-[#d9fdd3] text-stone-900"}`}
                    >
                      <p className="whitespace-pre-wrap break-words">{m.type === "template" ? `Plantilla ${m.body}` : m.body}</p>
                      <p className="mt-0.5 text-right text-[11px] text-stone-500">{time(m.createdAt, tz)}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
          {c.windowOpen ? (
            <ActionForm action={reply} reset className="flex flex-wrap items-end gap-2 border-t border-stone-200 bg-white p-3">
              <input type="hidden" name="id" value={c.id} />
              <label htmlFor="text" className="sr-only">
                Respuesta
              </label>
              <textarea id="text" name="text" required rows={2} maxLength={4096} placeholder="Escribe una respuesta…" className={`${input} min-w-0 flex-1 resize-none`} />
              <button type="submit" className={btn}>
                <Icon name="send" className="size-4" /> Enviar
              </button>
              {!human && <p className="basis-full text-xs text-stone-500">Al responder, el equipo toma el control y el asistente deja de contestar.</p>}
            </ActionForm>
          ) : (
            <p className="flex items-start gap-2 border-t border-stone-200 bg-amber-50 p-4 text-sm text-amber-900">
              <Icon name="clock" className="mt-0.5 size-4 shrink-0" />
              Pasaron más de 24 h desde el último mensaje del paciente: WhatsApp no permite escribirle texto libre hasta que vuelva a escribir. Si es urgente,
              llámale.
            </p>
          )}
        </section>

        <aside className={`${card} flex flex-col gap-3 self-start lg:max-h-full lg:overflow-y-auto`} aria-labelledby="proximas">
          <h2 id="proximas" className={h2}>
            Próximas citas
          </h2>
          {c.upcoming.length ? (
            <ul className="flex flex-col gap-2">
              {c.upcoming.map((a) => (
                <li key={a.id} className="rounded-lg border border-stone-200 p-3">
                  <p className="text-sm font-medium text-stone-900 first-letter:uppercase">{dateTime(a.startsAt, tz)}</p>
                  <p className="mt-0.5 text-xs text-stone-500">
                    {a.service} · {a.professional}
                  </p>
                  <span className={`${badge} mt-2 ${STATUS_STYLE[a.status]}`}>{STATUS_LABEL[a.status]}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className={muted}>Ninguna.</p>
          )}
          {me.role === "ADMIN" && (
            <Link href={`/configuracion/pacientes/${c.patientId}`} className="mt-2 flex items-center gap-1.5 border-t border-stone-100 pt-3 text-xs text-stone-500 hover:text-stone-800">
              <Icon name="shield" className="size-3.5" /> Exportar o borrar sus datos
            </Link>
          )}
        </aside>
      </div>
    </div>
  );
}
