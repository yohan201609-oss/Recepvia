"use server";
// Server Actions del panel. La autorización la hace la API (StaffGuard) con la sesión de la cookie;
// aquí solo se arma la petición y se traduce el error a un mensaje para el formulario.
import { refresh } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { api, ApiError, apiPublic, SESSION_COOKIE, type WeeklyHours } from "@/lib/api";

export type FormState = { error?: string; ok?: boolean; notice?: string } | null;

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

/** Ejecuta la mutación; si la API la rechaza devuelve su mensaje. Los redirect (401) siguen su curso. */
async function run(fn: () => Promise<unknown>): Promise<FormState> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  refresh();
  return { ok: true };
}

// --- Sesión ---

export async function login(_: FormState, fd: FormData): Promise<FormState> {
  let res: Response;
  try {
    res = await apiPublic("/auth/login", { email: str(fd, "email"), password: String(fd.get("password") ?? "") });
  } catch (e) {
    if (e instanceof ApiError) return { error: e.message };
    throw e;
  }
  if (res.status === 401 || res.status === 400) return { error: "Email o contraseña incorrectos." };
  if (res.status === 429) return { error: "Demasiados intentos. Espera 15 minutos e inténtalo de nuevo." };
  if (!res.ok) return { error: "No se pudo iniciar sesión. Intenta de nuevo." };
  const { token, expiresAt } = (await res.json()) as { token: string; expiresAt: string };
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: new Date(expiresAt),
  });
  redirect("/");
}

export async function changePassword(_: FormState, fd: FormData): Promise<FormState> {
  const [currentPassword, newPassword] = [String(fd.get("currentPassword") ?? ""), String(fd.get("newPassword") ?? "")];
  if (newPassword !== String(fd.get("repeatPassword") ?? "")) return { error: "Las dos contraseñas nuevas no coinciden." };
  return run(() => api("/auth/password", { method: "POST", body: { currentPassword, newPassword } }));
}

export async function logout() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await apiPublic("/auth/logout", undefined, token).catch(() => undefined);
  store.delete(SESSION_COOKIE);
  redirect("/login");
}

// --- Citas y bloqueos ---

export async function setOutcome(_: FormState, fd: FormData) {
  return run(() => api(`/dashboard/appointments/${encodeURIComponent(str(fd, "id"))}/outcome`, { method: "POST", body: { status: str(fd, "status") } }));
}

export async function cancelAppointment(_: FormState, fd: FormData): Promise<FormState> {
  let notified = false;
  const res = await run(async () => {
    ({ patientNotified: notified } = await api<{ patientNotified: boolean }>(`/dashboard/appointments/${encodeURIComponent(str(fd, "id"))}/cancel`, { method: "POST" }));
  });
  if (!res?.ok) return res;
  return {
    ok: true,
    notice: notified
      ? "Cita cancelada. Se le avisó al paciente por WhatsApp."
      : "Cita cancelada. No se le pudo avisar por WhatsApp (no ha escrito en las últimas 24 h o pidió BAJA): llámale.",
  };
}

export async function createAppointment(_: FormState, fd: FormData) {
  return run(() =>
    api("/dashboard/appointments", {
      method: "POST",
      body: {
        phone: str(fd, "phone"),
        name: str(fd, "name") || null,
        serviceId: str(fd, "serviceId"),
        professionalId: str(fd, "professionalId"),
        date: str(fd, "date"),
        time: str(fd, "time"),
      },
    }),
  );
}

export async function createTimeOff(_: FormState, fd: FormData) {
  return run(() =>
    api("/dashboard/time-off", {
      method: "POST",
      body: {
        professionalId: str(fd, "professionalId") || null,
        from: str(fd, "from"),
        to: str(fd, "to"),
        reason: str(fd, "reason") || null,
        force: fd.get("force") === "on",
      },
    }),
  );
}

export async function deleteTimeOff(_: FormState, fd: FormData) {
  return run(() => api(`/dashboard/time-off/${encodeURIComponent(str(fd, "id"))}`, { method: "DELETE" }));
}

// --- Conversaciones ---

export async function setMode(_: FormState, fd: FormData) {
  return run(() => api(`/dashboard/conversations/${encodeURIComponent(str(fd, "id"))}/mode`, { method: "POST", body: { mode: str(fd, "mode") } }));
}

export async function reply(_: FormState, fd: FormData) {
  return run(() => api(`/dashboard/conversations/${encodeURIComponent(str(fd, "id"))}/reply`, { method: "POST", body: { text: str(fd, "text") } }));
}

// --- Configuración ---

/** FAQ como líneas "tema: texto". */
function parseFaq(text: string): Record<string, string> | string {
  const faq: Record<string, string> = {};
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const i = line.indexOf(":");
    if (i < 1) return `Falta ":" en la línea "${line.slice(0, 40)}". Usa el formato tema: texto.`;
    faq[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return faq;
}

export async function setBaseline(_: FormState, fd: FormData): Promise<FormState> {
  const raw = str(fd, "noShowRate").replace(",", ".");
  const noShowRate = raw === "" ? null : Number(raw);
  if (noShowRate !== null && !(noShowRate >= 0 && noShowRate <= 100)) return { error: "Escribe un porcentaje entre 0 y 100." };
  return run(() => api("/dashboard/baseline", { method: "PUT", body: { noShowRate } }));
}

export async function updateClinic(_: FormState, fd: FormData) {
  const faq = parseFaq(str(fd, "faq"));
  if (typeof faq === "string") return { error: faq };
  return run(() =>
    api("/dashboard/clinic", { method: "PUT", body: { name: str(fd, "name"), address: str(fd, "address") || null, mapsUrl: str(fd, "mapsUrl") || null, faq } }),
  );
}

export async function saveService(_: FormState, fd: FormData) {
  const id = str(fd, "id");
  const body = {
    name: str(fd, "name"),
    durationMinutes: Number(str(fd, "durationMinutes")),
    priceText: str(fd, "priceText") || null,
    active: fd.get("active") === "on",
    professionalIds: fd.getAll("professionalIds").map(String),
  };
  return run(() => api(id ? `/dashboard/services/${encodeURIComponent(id)}` : "/dashboard/services", { method: id ? "PUT" : "POST", body }));
}

/** Horario por día como "08:00-12:00, 14:00-18:00" en los campos h0 (domingo) … h6 (sábado). */
function parseHours(fd: FormData): WeeklyHours | string {
  const hours: WeeklyHours = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    for (const part of str(fd, `h${weekday}`).split(",").map((p) => p.trim()).filter(Boolean)) {
      const m = /^(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/.exec(part);
      if (!m) return `Horario no válido: "${part}". Usa el formato 08:00-12:00.`;
      const pad = (h: string, min: string) => `${h.padStart(2, "0")}:${min}`;
      hours.push({ weekday, start: pad(m[1], m[2]), end: pad(m[3], m[4]) });
    }
  }
  return hours;
}

export async function saveProfessional(_: FormState, fd: FormData) {
  const weeklyHours = parseHours(fd);
  if (typeof weeklyHours === "string") return { error: weeklyHours };
  const id = str(fd, "id");
  const body = { name: str(fd, "name"), active: fd.get("active") === "on", weeklyHours };
  return run(() => api(id ? `/dashboard/professionals/${encodeURIComponent(id)}` : "/dashboard/professionals", { method: id ? "PUT" : "POST", body }));
}

// --- Datos de un paciente (solo administradores; lo comprueba la API) ---

export async function findPatient(_: FormState, fd: FormData): Promise<FormState> {
  let id = "";
  const res = await run(async () => {
    ({ id } = await api<{ id: string }>("/dashboard/patients/find", { method: "POST", body: { phone: str(fd, "phone") } }));
  });
  if (res?.error) return res;
  redirect(`/configuracion/pacientes/${encodeURIComponent(id)}`);
}

// --- Equipo (solo administradores; la API lo exige) ---

const passwordNotice = (email: string, password: string) =>
  `Contraseña de ${email}:\n${password}\nCópiala ahora y dásela en persona: no se vuelve a mostrar. Podrá cambiarla en Mi cuenta.`;

export async function addMember(_: FormState, fd: FormData): Promise<FormState> {
  const email = str(fd, "email").toLowerCase();
  let password = "";
  const res = await run(async () => {
    ({ password } = await api<{ password: string }>("/dashboard/staff", { method: "POST", body: { email, role: str(fd, "role") } }));
  });
  return res?.error ? res : { ok: true, notice: passwordNotice(email, password) };
}

export async function resetMember(_: FormState, fd: FormData): Promise<FormState> {
  let password = "";
  const res = await run(async () => {
    ({ password } = await api<{ password: string }>(`/dashboard/staff/${encodeURIComponent(str(fd, "id"))}/password`, { method: "POST" }));
  });
  return res?.error ? res : { ok: true, notice: passwordNotice(str(fd, "email"), password) };
}

export async function removeMember(_: FormState, fd: FormData): Promise<FormState> {
  return run(() => api(`/dashboard/staff/${encodeURIComponent(str(fd, "id"))}`, { method: "DELETE" }));
}

export async function erasePatient(_: FormState, fd: FormData): Promise<FormState> {
  if (str(fd, "confirm") !== "BORRAR") return { error: "Escribe BORRAR para confirmar." };
  const res = await run(() => api(`/dashboard/patients/${encodeURIComponent(str(fd, "id"))}`, { method: "DELETE" }));
  if (res?.error) return res;
  redirect("/configuracion/pacientes?borrado=1");
}
