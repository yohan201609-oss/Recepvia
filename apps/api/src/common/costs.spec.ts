import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { costReport, ratesFor, type Rates } from './costs.js';

const rates: Rates[] = [
  { from: '2026-01-01', claude: { haiku: { input: 1, output: 5 } }, whatsapp: { SERVICE: 0, UTILITY: 0.02 } },
  { from: '2026-07-01', claude: { haiku: { input: 0.1, output: 0.5 } }, whatsapp: { SERVICE: 0, UTILITY: 0.01, MARKETING: null } },
];

describe('costReport', () => {
  it('usa la tarifa vigente el primer día del mes', () => {
    expect(ratesFor('2026-06', rates)?.from).toBe('2026-01-01');
    expect(ratesFor('2026-07', rates)?.from).toBe('2026-07-01');
    expect(ratesFor('2025-12', rates)).toBeUndefined();
  });

  it('suma Claude y WhatsApp por clínica y avisa de lo que no tiene precio', () => {
    const [a, b] = costReport(
      '2026-12',
      [
        { clinicId: 'a', model: 'haiku', inputTokens: 2_000_000, outputTokens: 1_000_000 },
        { clinicId: 'a', model: 'otro-modelo', inputTokens: 10, outputTokens: 10 },
      ],
      [
        { clinicId: 'a', category: 'UTILITY', count: 100 },
        { clinicId: 'a', category: 'SERVICE', count: 40 },
        { clinicId: 'b', category: 'MARKETING', count: 5 },
      ],
      rates,
    );
    expect(a).toMatchObject({ clinicId: 'a', inputTokens: 2_000_010, claudeUsd: 0.7, messages: { UTILITY: 100, SERVICE: 40 }, whatsappUsd: 1, missing: ['otro-modelo'] });
    expect(a.totalUsd).toBeCloseTo(1.7);
    expect(b).toMatchObject({ clinicId: 'b', totalUsd: 0, messages: { MARKETING: 5 }, missing: ['WhatsApp MARKETING'] });
  });

  it('rates.json es válido y tiene precio para el modelo por defecto', () => {
    const file = JSON.parse(readFileSync(join(import.meta.dirname, '../../prisma/rates.json'), 'utf8')) as { rates: Rates[] };
    expect(ratesFor('2026-12', file.rates)?.claude['claude-haiku-5-5']).toEqual({ input: 0.1, output: 0.5 });
  });
});
