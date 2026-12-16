// Reporte de costos por clínica de un mes: pnpm costs [YYYY-MM]   (por defecto, el mes en curso)
// En el VPS: docker compose -f docker-compose.prod.yml exec api tsx prisma/costs.ts 2026-12
// Tarifas en prisma/rates.json (o RATES_FILE). Meses en APP_TIMEZONE.
import '../src/env.js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PrismaPg } from '@prisma/adapter-pg';
import { addMonths, format, parse } from 'date-fns';
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz';
import { costReport, type Rates } from '../src/common/costs.js';
import { PrismaClient } from '../src/generated/prisma/client.js';

const tz = process.env.APP_TIMEZONE ?? 'America/Santo_Domingo';
const arg = process.argv.slice(2).find((a) => a !== '--');
if (arg && !/^\d{4}-(0[1-9]|1[0-2])$/.test(arg)) {
  console.error('Uso: pnpm costs [YYYY-MM]');
  process.exit(1);
}
const month = arg ?? formatInTimeZone(new Date(), tz, 'yyyy-MM');
const next = format(addMonths(parse(month, 'yyyy-MM', new Date()), 1), 'yyyy-MM');
const createdAt = { gte: fromZonedTime(`${month}-01T00:00:00`, tz), lt: fromZonedTime(`${next}-01T00:00:00`, tz) };
const rates = (JSON.parse(readFileSync(process.env.RATES_FILE ?? join(import.meta.dirname, 'rates.json'), 'utf8')) as { rates: Rates[] }).rates;

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
try {
  const [usage, messages, clinics] = await Promise.all([
    prisma.usageLog.groupBy({ by: ['clinicId', 'model'], where: { createdAt }, _sum: { inputTokens: true, outputTokens: true } }),
    prisma.messageCostLog.groupBy({ by: ['clinicId', 'category'], where: { createdAt }, _count: { _all: true } }),
    prisma.clinic.findMany({ select: { id: true, name: true } }),
  ]);
  const report = costReport(
    month,
    usage.map((u) => ({ clinicId: u.clinicId, model: u.model, inputTokens: u._sum.inputTokens ?? 0, outputTokens: u._sum.outputTokens ?? 0 })),
    messages.map((m) => ({ clinicId: m.clinicId, category: m.category, count: m._count._all })),
    rates,
  );
  const name = new Map(clinics.map((c) => [c.id, c.name]));
  const usd = (n: number) => Number(n.toFixed(4));

  console.log(`Costos de ${month} (${tz}). Precios en US$.\n`);
  if (!report.length) console.log('Sin actividad ese mes.');
  else
    console.table(
      Object.fromEntries(
        report.map((c) => [
          name.get(c.clinicId) ?? c.clinicId,
          {
            'Tokens entrada': c.inputTokens,
            'Tokens salida': c.outputTokens,
            Claude: usd(c.claudeUsd),
            'WA servicio': c.messages.SERVICE ?? 0,
            'WA utilidad': c.messages.UTILITY ?? 0,
            'WA marketing': c.messages.MARKETING ?? 0,
            WhatsApp: usd(c.whatsappUsd),
            Total: usd(c.totalUsd),
          },
        ]),
      ),
    );
  const missing = [...new Set(report.flatMap((c) => c.missing))];
  if (missing.length) console.log(`\nSin precio en rates.json (no sumado): ${missing.join(', ')}`);
  console.log(
    '\nWhatsApp es una estimación máxima: Meta no cobra las plantillas de utilidad enviadas mientras la conversación está abierta (24 h).' +
      '\nEl importe exacto está en WhatsApp Manager → Información de facturación.',
  );
} finally {
  await prisma.$disconnect();
}
