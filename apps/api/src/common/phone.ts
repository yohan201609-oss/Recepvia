/** Teléfono a E.164. Diez dígitos se toman como número dominicano / NANP (+1). */
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  const e164 = raw.trim().startsWith('+') ? `+${digits}` : digits.length === 10 ? `+1${digits}` : digits.length === 11 && digits.startsWith('1') ? `+${digits}` : null;
  return e164 && /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : null;
}
