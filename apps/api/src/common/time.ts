// Formato de fechas para el paciente: siempre en la zona de la clínica. En la base todo va en UTC.
import { formatInTimeZone } from 'date-fns-tz';
import { es } from 'date-fns/locale';

/** "mar 9 dic, 9:00 a. m." en la zona de la clínica; cabe en los 24 caracteres de una fila de lista. */
export const formatSlot = (d: Date, tz: string) => formatInTimeZone(d, tz, 'EEE d MMM, h:mm aaa', { locale: es });

/** "jueves 10 de enero, 9:00 am": para textos y para que el agente lo repita tal cual. */
export const formatLong = (d: Date, tz: string) => formatInTimeZone(d, tz, "EEEE d 'de' MMMM, h:mm aaa", { locale: es });

/** ISO con el desfase de la clínica ("2030-01-10T09:00:00-04:00"): lo que ve y devuelve el agente. */
export const isoInZone = (d: Date, tz: string) => formatInTimeZone(d, tz, "yyyy-MM-dd'T'HH:mm:ssXXX");

/** Fecha local YYYY-MM-DD en la zona de la clínica. */
export const localDate = (d: Date, tz: string) => formatInTimeZone(d, tz, 'yyyy-MM-dd');
