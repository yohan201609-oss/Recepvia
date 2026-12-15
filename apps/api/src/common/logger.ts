// Registros de la API: JSON en producción (una línea por evento, se filtra con `docker compose logs api | grep`),
// texto con color en desarrollo. Cada log.error va además a Sentry si SENTRY_DSN está puesto (si no, Sentry no hace nada).
import { ConsoleLogger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import type { ErrorEvent } from '@sentry/node';

/** Inicia Sentry. Va antes de crear la app (main.ts). Sin SENTRY_DSN no envía nada. */
export function initSentry() {
  if (!process.env.SENTRY_DSN) return;
  Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.NODE_ENV ?? 'development', beforeSend: scrub });
}

/**
 * Nada de la petición sale hacia Sentry: el cuerpo lleva mensajes y teléfonos de pacientes (webhook) o contraseñas
 * (login), y las cabeceras el token de sesión. Solo el error, su pila y los ids de los mensajes de log.
 * ponytail: un error de validación de Prisma puede citar los datos de la consulta en su mensaje; si aparece alguno,
 * recortar `exception.values[].value` aquí.
 */
export function scrub(event: ErrorEvent): ErrorEvent {
  delete event.request;
  delete event.user;
  return event;
}

/** Los ids (cuid) cambian en cada error: se quitan para que Sentry agrupe los iguales en una sola incidencia. */
const withoutIds = (s: string) => s.replace(/\bc[a-z0-9]{20,}\b/g, '<id>');

export class AppLogger extends ConsoleLogger {
  override error(message: unknown, ...rest: unknown[]) {
    super.error(message, ...rest);
    const context = rest.findLast((x): x is string => typeof x === 'string');
    const err = [message, ...rest].find((x): x is Error => x instanceof Error);
    const text = typeof message === 'string' ? message : undefined;
    if (err) Sentry.captureException(err, { tags: { context }, extra: { message: text } });
    else Sentry.captureMessage(String(message), { level: 'error', tags: { context }, fingerprint: [context ?? '', withoutIds(String(message))] });
  }
}
