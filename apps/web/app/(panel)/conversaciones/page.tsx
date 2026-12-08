import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Loading } from "@/components/loading";
import { badge, h1, muted } from "@/components/ui";
import { api, type ConversationSummary, type Me } from "@/lib/api";
import { dateTime } from "@/lib/format";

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
    <div className="flex flex-col gap-4">
      <div>
        <h1 className={h1}>Conversaciones</h1>
        <p className={muted}>{waiting ? `${waiting} ${waiting === 1 ? "espera" : "esperan"} a alguien del equipo.` : "Ninguna espera a alguien del equipo."}</p>
      </div>
      {rows.length === 0 ? (
        <p className={muted}>Todavía no hay conversaciones.</p>
      ) : (
        <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200 bg-white">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`/conversaciones/${c.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-zinc-50">
                <div className="min-w-48 flex-1">
                  <p className="text-sm font-medium text-zinc-900">{c.patient.name ?? c.patient.phone}</p>
                  {c.lastMessage && (
                    <p className="truncate text-xs text-zinc-500">
                      {c.lastMessage.direction === "OUT" ? "Clínica: " : ""}
                      {c.lastMessage.preview}
                    </p>
                  )}
                </div>
                {c.needsHuman ? (
                  <span className={`${badge} bg-red-50 text-red-800 ring-red-200`}>Necesita a alguien</span>
                ) : c.mode === "HUMAN" ? (
                  <span className={`${badge} bg-zinc-100 text-zinc-700 ring-zinc-200`}>Equipo</span>
                ) : (
                  <span className={`${badge} bg-teal-50 text-teal-800 ring-teal-200`}>Asistente</span>
                )}
                {c.lastMessage && <span className="w-32 text-right text-xs text-zinc-500">{dateTime(c.lastMessage.at, me.timezone)}</span>}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
