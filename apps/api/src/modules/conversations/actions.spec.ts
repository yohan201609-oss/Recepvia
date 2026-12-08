import { decodeAction, encodeAction, formatSlot, type Action } from './actions.js';

const startsAt = new Date('2030-01-07T13:00:00Z');

describe('payloads de botones', () => {
  it.each<Action>([
    { action: 'CONFIRM', appointmentId: 'a1' },
    { action: 'CHANGE', appointmentId: 'a1' },
    { action: 'CANCEL', appointmentId: 'a1' },
    { action: 'RESCHEDULE', appointmentId: 'a1', startsAt },
    { action: 'WAITLIST', entryId: 'w1', professionalId: 'p1', startsAt },
    { action: 'PROPOSAL_OK', proposalId: 'pr1' },
    { action: 'PROPOSAL_NO', proposalId: 'pr1' },
  ])('ida y vuelta: $action', (a) => expect(decodeAction(encodeAction(a))).toEqual(a));

  it('rechaza payloads ajenos o mal formados', () => {
    for (const p of ['', 'Confirmo', 'CONFIRM', 'CONFIRM|a1|x', 'RESCHEDULE|a1', 'RESCHEDULE|a1|NO-ES-FECHA', 'WAITLIST|w1|p1', 'BORRAR|a1', 'POK', 'POK|pr1|x', 'PROPOSAL_OK|pr1'])
      expect(decodeAction(p)).toBeNull();
  });

  it('formatSlot usa la zona de la clínica y cabe en una fila de lista', () => {
    const s = formatSlot(startsAt, 'America/Santo_Domingo');
    expect(s).toBe('lun 7 ene, 9:00 am');
    expect(s.length).toBeLessThanOrEqual(24);
  });
});
