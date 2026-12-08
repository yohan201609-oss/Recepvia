// Payloads de botones y filas de lista: acciones deterministas que no pasan por la IA.
export { formatSlot } from '../../common/time.js';

export type Action =
  | { action: 'CONFIRM'; appointmentId: string }
  | { action: 'CHANGE'; appointmentId: string }
  | { action: 'CANCEL'; appointmentId: string }
  | { action: 'RESCHEDULE'; appointmentId: string; startsAt: Date }
  | { action: 'WAITLIST'; entryId: string; professionalId: string; startsAt: Date }
  | { action: 'PROPOSAL_OK'; proposalId: string } // "Confirmar" una propuesta del agente
  | { action: 'PROPOSAL_NO'; proposalId: string }; // "Cambiar" / "No"

const PROPOSAL_CODES = { PROPOSAL_OK: 'POK', PROPOSAL_NO: 'PNO' } as const;

// Formato compacto "ACCION|id|...|fecha(ms en base 36)": cabe de sobra en los 256 caracteres de Meta.
const ms = (d: Date) => (+d).toString(36);
const date = (s: string | undefined) => (s && /^[0-9a-z]+$/.test(s) ? new Date(parseInt(s, 36)) : null);

export function encodeAction(a: Action): string {
  switch (a.action) {
    case 'RESCHEDULE':
      return `RESCHEDULE|${a.appointmentId}|${ms(a.startsAt)}`;
    case 'WAITLIST':
      return `WAITLIST|${a.entryId}|${a.professionalId}|${ms(a.startsAt)}`;
    case 'PROPOSAL_OK':
    case 'PROPOSAL_NO':
      return `${PROPOSAL_CODES[a.action]}|${a.proposalId}`;
    default:
      return `${a.action}|${a.appointmentId}`;
  }
}

/** null si el payload no es nuestro o está mal formado (el paciente no puede forjar más que lo que ya puede pedir). */
export function decodeAction(payload: string): Action | null {
  const [action, a, b, c] = payload.split('|');
  if (!a) return null;
  if (action === 'POK' || action === 'PNO')
    return b === undefined ? { action: action === 'POK' ? 'PROPOSAL_OK' : 'PROPOSAL_NO', proposalId: a } : null;
  if (action === 'CONFIRM' || action === 'CHANGE' || action === 'CANCEL') return b === undefined ? { action, appointmentId: a } : null;
  if (action === 'RESCHEDULE') {
    const startsAt = date(b);
    return startsAt && c === undefined ? { action, appointmentId: a, startsAt } : null;
  }
  if (action === 'WAITLIST') {
    const startsAt = date(c);
    return b && startsAt ? { action, entryId: a, professionalId: b, startsAt } : null;
  }
  return null;
}
