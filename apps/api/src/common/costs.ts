// Costos por clínica y mes: tokens de Claude (UsageLog) y mensajes de WhatsApp por categoría (MessageCostLog),
// valorados con las tarifas de prisma/rates.json. Sin acceso a datos: el script prisma/costs.ts hace las consultas.

/** Tarifas vigentes desde `from` (YYYY-MM-DD) hasta la siguiente entrada. `null` = precio aún no cargado. */
export type Rates = {
  from: string;
  claude: Record<string, { input: number; output: number }>; // US$ por millón de tokens, por modelo
  whatsapp: Record<string, number | null>; // US$ por mensaje, por categoría (SERVICE, UTILITY, MARKETING, AUTHENTICATION)
};

export type UsageRow = { clinicId: string; model: string; inputTokens: number; outputTokens: number };
export type MessageRow = { clinicId: string; category: string; count: number };

export type ClinicCost = {
  clinicId: string;
  inputTokens: number;
  outputTokens: number;
  claudeUsd: number;
  messages: Record<string, number>;
  whatsappUsd: number;
  totalUsd: number;
  /** Modelos o categorías usados ese mes sin precio cargado: su costo no está sumado. */
  missing: string[];
};

/** La entrada de tarifas vigente el primer día del mes (YYYY-MM). */
export function ratesFor(month: string, all: Rates[]): Rates | undefined {
  return all.filter((r) => r.from <= `${month}-01`).sort((a, b) => b.from.localeCompare(a.from))[0];
}

export function costReport(month: string, usage: UsageRow[], messages: MessageRow[], all: Rates[]): ClinicCost[] {
  const rates = ratesFor(month, all);
  const byClinic = new Map<string, ClinicCost>();
  const get = (clinicId: string) => {
    let c = byClinic.get(clinicId);
    if (!c) byClinic.set(clinicId, (c = { clinicId, inputTokens: 0, outputTokens: 0, claudeUsd: 0, messages: {}, whatsappUsd: 0, totalUsd: 0, missing: [] }));
    return c;
  };
  const miss = (c: ClinicCost, what: string) => c.missing.includes(what) || c.missing.push(what);

  for (const u of usage) {
    const c = get(u.clinicId);
    c.inputTokens += u.inputTokens;
    c.outputTokens += u.outputTokens;
    const p = rates?.claude[u.model];
    if (p) c.claudeUsd += (u.inputTokens * p.input + u.outputTokens * p.output) / 1e6;
    else miss(c, u.model);
  }
  for (const m of messages) {
    const c = get(m.clinicId);
    c.messages[m.category] = (c.messages[m.category] ?? 0) + m.count;
    const p = rates?.whatsapp[m.category];
    if (typeof p === 'number') c.whatsappUsd += m.count * p;
    else miss(c, `WhatsApp ${m.category}`);
  }
  for (const c of byClinic.values()) c.totalUsd = c.claudeUsd + c.whatsappUsd;
  return [...byClinic.values()].sort((a, b) => b.totalUsd - a.totalUsd);
}
