// Cliente de la API de Recepvia, solo en el servidor. El navegador nunca habla con la API:
// guarda el token de sesión en una cookie httpOnly y Next lo reenvía como Bearer.
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const SESSION_COOKIE = "rv_session";
const API_URL = process.env.API_URL ?? "http://localhost:3001";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const UNREACHABLE = "No hay conexión con el servidor. Inténtalo de nuevo en un momento; si sigue fallando, avisa a soporte.";

/** fetch a la API. Si no responde (caída, reiniciando, sin red) es un ApiError con un mensaje para recepción, no un TypeError. */
async function call(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${API_URL}${path}`, { ...init, cache: "no-store" });
  } catch {
    throw new ApiError(503, UNREACHABLE);
  }
}

/** Llama a la API con la sesión del usuario. Sin sesión válida → /login. */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) redirect("/login");
  const res = await call(path, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (res.status === 401) redirect("/login");
  if (!res.ok) throw new ApiError(res.status, await errorMessage(res));
  return (res.status === 204 ? undefined : await res.json()) as T;
}

/** Login y logout no llevan sesión previa. Si la API no responde lanza ApiError (UNREACHABLE). */
export async function apiPublic(path: string, body?: unknown, token?: string): Promise<Response> {
  return call(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function errorMessage(res: Response): Promise<string> {
  // Los 5xx no traen un mensaje útil para recepción (y pueden traer detalles internos).
  if (res.status >= 500) return "No se pudo completar. Inténtalo de nuevo; si sigue fallando, avisa a soporte.";
  const data = (await res.json().catch(() => null)) as { message?: string | string[] } | null;
  const m = data?.message;
  return Array.isArray(m) ? m.join(". ") : (m ?? `Error ${res.status}`);
}

// --- Tipos de las respuestas (espejo de apps/api/src/modules/dashboard) ---

/** now (ISO) y today (YYYY-MM-DD en la zona de la clínica) vienen del reloj de la API. */
export type Me = { userId: string; clinicId: string; email: string; role: string; clinicName: string; timezone: string; now: string; today: string };
export type TeamMember = { id: string; email: string; role: "ADMIN" | "STAFF" };
export type Status = "BOOKED" | "CONFIRMED" | "CANCELLED" | "NO_SHOW" | "COMPLETED";

export type Agenda = {
  timezone: string;
  appointments: {
    id: string;
    startsAt: string;
    endsAt: string;
    status: Status;
    source: "WHATSAPP_AGENT" | "STAFF" | "WAITLIST";
    confirmedAt: string | null;
    professionalId: string;
    patient: { id: string; name: string | null; phone: string };
    service: { name: string };
    professional: { name: string };
  }[];
  timeOff: { id: string; startsAt: string; endsAt: string; reason: string | null; professionalId: string | null; professional: { name: string } | null }[];
  professionals: { id: string; name: string }[];
  services: { id: string; name: string; durationMinutes: number; professionalIds: string[] }[];
};

export type ConversationSummary = {
  id: string;
  mode: "AGENT" | "HUMAN";
  lastInboundAt: string | null;
  patient: { name: string | null; phone: string };
  needsHuman: boolean;
  lastMessage: { direction: "IN" | "OUT"; preview: string; at: string } | null;
};

export type ConversationThread = {
  id: string;
  mode: "AGENT" | "HUMAN";
  lastInboundAt: string | null;
  patientId: string;
  patient: { name: string | null; phone: string; optOutAt: string | null };
  messages: { id: string; direction: "IN" | "OUT"; type: string; body: string; createdAt: string }[];
  windowOpen: boolean;
  upcoming: { id: string; startsAt: string; status: Status; service: string; professional: string }[];
};

/** Lo que usa el panel de la copia de datos; el archivo lleva todo lo que devuelve la API. */
export type PatientExport = {
  paciente: { nombre: string | null; telefono: string };
  citas: unknown[];
  mensajes: unknown[];
  listaDeEspera: unknown[];
};

export type WeeklyHours = { weekday: number; start: string; end: string }[];
export type Config = {
  clinic: { name: string; timezone: string; address: string | null; mapsUrl: string | null; faq: Record<string, string> | null };
  services: { id: string; name: string; durationMinutes: number; priceText: string | null; active: boolean; professionalIds: string[] }[];
  professionals: { id: string; name: string; active: boolean; weeklyHours: WeeklyHours }[];
};

export type MonthResult = {
  month: string;
  bookedByAgent: number;
  bookedByAgentAfterHours: number;
  appointments: number;
  confirmed: number;
  confirmationRate: number | null;
  completed: number;
  noShows: number;
  noShowRate: number | null;
  recoveredFromWaitlist: number;
  /** Mediana, en segundos, de lo que tardó el paciente en recibir respuesta; null sin turnos respondidos. */
  responseSeconds: number | null;
};
export type Results = { baselineNoShowRate: number | null; months: MonthResult[] };
