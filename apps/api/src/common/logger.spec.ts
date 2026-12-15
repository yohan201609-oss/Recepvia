import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';
import { AppLogger, scrub } from './logger.js';

vi.mock('@sentry/node', () => ({ captureException: vi.fn(), captureMessage: vi.fn() }));

describe('AppLogger', () => {
  const log = new AppLogger({ json: true });
  vi.spyOn(process.stderr, 'write').mockReturnValue(true);
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);

  it('manda a Sentry los errores con su pila y agrupa los mensajes sin ids', () => {
    const err = new Error('boom');
    log.error('Fallo del agente (conversación cmxntuz1v0000twn65orr0saf)', err, 'ConversationsService');
    expect(Sentry.captureException).toHaveBeenCalledWith(err, expect.objectContaining({ tags: { context: 'ConversationsService' } }));

    log.error('Fallo al reaccionar a BOOKED de la cita cmxntuz3a0001twn633n3l9c7', 'SchedulingService');
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Fallo al reaccionar a BOOKED de la cita cmxntuz3a0001twn633n3l9c7',
      expect.objectContaining({ fingerprint: ['SchedulingService', 'Fallo al reaccionar a BOOKED de la cita <id>'] }),
    );
  });

  it('log/warn no van a Sentry', () => {
    vi.mocked(Sentry.captureMessage).mockClear();
    log.warn('aviso', 'X');
    log.log('hola', 'X');
    expect(Sentry.captureMessage).not.toHaveBeenCalled();
  });

  it('no envía la petición (cuerpo con mensajes del paciente, cabeceras con el token) ni el usuario', () => {
    const event = { request: { data: '{"text":"me duele"}', headers: { authorization: 'Bearer x' } }, user: { ip_address: '1.2.3.4' }, message: 'm' } as unknown as ErrorEvent;
    expect(scrub(event)).toEqual({ message: 'm' });
  });
});
