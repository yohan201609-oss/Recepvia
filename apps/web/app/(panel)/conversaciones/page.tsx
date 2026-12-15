import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Icon } from "@/components/icons";
import { Loading } from "@/components/loading";
import { EmptyState, PageHeader } from "@/components/page";
import { avatarColor, badge, initials, panel } from "@/components/ui";
import { api, type ConversationSummary, type Me } from "@/lib/api";
import { dateTime, phone } from "@/lib/format";

export const metadata: Metadata = { title: "Conversaciones · Recepvia" };

export default function ConversationsPage() {
  return (
    <Suspense fallback={<Loading />}>
      <List />
    </Suspense>
  );
}

async function List() {
  const [me, rows] = await Promise.all([api<Me>("/auth/me"), api<ConversationSummary[]>("/dashboard/conversations")]);
  const waiting = rows.filter((c) => c.needsHuman).length;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Conversaciones"
        subtitle={waiting ? `${waiting} ${waiting === 1 ? "espera" : "esperan"} a alguien del equipo` : "Ninguna espera a alguien del equipo: el asistente las lleva."}
      />
      {rows.length === 0 ? (
        <div className={panel}>
          <EmptyState icon="chat" title="Todavía no hay conversaciones">
            Cuando un paciente escriba al WhatsApp de la clínica aparecerá aquí.
          </EmptyState>
        </div>
      ) : (
        <ul className={`${panel} divide-y divide-stone-100 overflow-hidden`}>
          {rows.map((c) => {
            const name = c.patient.name ?? phone(c.patient.phone);
            return (
              <li key={c.id}>
                <Link
                  href={`/conversaciones/${c.id}`}
                  className={`flex items-center gap-4 px-5 py-3.5 hover:bg-stone-50 ${c.needsHuman ? "bg-red-50/40" : ""}`}
                >
                  <span
                    aria-hidden="true"
                    className={`relative grid size-10 shrink-0 place-items-center rounded-full text-sm font-semibold ${avatarColor(c.patient.phone)}`}
                  >
                    {c.patient.name ? initials(c.patient.name) : <Icon name="user" className="size-4.5" />}
                    {c.needsHuman && <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-white bg-red-600" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className={`truncate text-sm ${c.needsHuman ? "font-semibold text-stone-950" : "font-medium text-stone-900"}`}>{name}</p>
                      {c.lastMessage && <span className="shrink-0 text-xs text-stone-500">{dateTime(c.lastMessage.at, me.timezone)}</span>}
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-3">
                      <p className="truncate text-sm text-stone-500">
                        {c.lastMessage ? (
                          <>
                            {c.lastMessage.direction === "OUT" && <span className="text-stone-400">Clínica: </span>}
                            {c.lastMessage.preview}
                          </>
                        ) : (
                          "Sin mensajes"
                        )}
                      </p>
                      {c.needsHuman ? (
                        <span className={`${badge} shrink-0 bg-red-50 text-red-800 ring-red-200`}>Necesita a alguien</span>
                      ) : c.mode === "HUMAN" ? (
                        <span className={`${badge} shrink-0 bg-stone-100 text-stone-700 ring-stone-200`}>Equipo</span>
                      ) : (
                        <span className={`${badge} shrink-0 bg-teal-50 text-teal-800 ring-teal-200`}>Asistente</span>
                      )}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
