import { fits, slotStarts, spread, subtract, workingIntervals, type WeeklyHours } from './availability.js';

const TZ = 'America/Santo_Domingo'; // UTC-4 todo el año
const MONDAY = '2030-01-07';
const TUESDAY = '2030-01-08';
/** Hora local de Santo Domingo → Date UTC. */
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00-04:00`);
const local = (d: Date) => new Date(+d - 4 * 3_600_000).toISOString().slice(0, 16).replace('T', ' ');
const PAST = new Date(0);

const hours: WeeklyHours = [1, 2].flatMap((weekday) => [
  { weekday, start: '08:00', end: '12:00' },
  { weekday, start: '14:00', end: '18:00' },
]);

function slots(opts: { from?: string; to?: string; busy?: { start: Date; end: Date }[]; duration?: number; now?: Date; h?: WeeklyHours }) {
  const working = workingIntervals(opts.h ?? hours, opts.from ?? MONDAY, opts.to ?? opts.from ?? MONDAY, TZ);
  return slotStarts(subtract(working, opts.busy ?? []), opts.duration ?? 60, 30, opts.now ?? PAST).map(local);
}

describe('disponibilidad', () => {
  it('convierte el horario local a UTC', () => {
    const [morning] = workingIntervals(hours, MONDAY, MONDAY, TZ);
    expect(morning.start.toISOString()).toBe('2030-01-07T12:00:00.000Z');
  });

  it('fin de jornada: no ofrece un inicio que se pase de la hora de cierre', () => {
    const s = slots({});
    expect(s).toContain('2030-01-07 11:00');
    expect(s).not.toContain('2030-01-07 11:30');
    expect(s.at(-1)).toBe('2030-01-07 17:00');
  });

  it('almuerzo: ninguna cita cruza de 12:00 a 14:00', () => {
    const s = slots({});
    expect(s.filter((x) => x > '2030-01-07 11:00' && x < '2030-01-07 14:00')).toEqual([]);
    expect(s).toContain('2030-01-07 14:00');
  });

  it('citas contiguas: se puede terminar justo cuando empieza otra y empezar justo cuando termina', () => {
    const s = slots({ busy: [{ start: at(MONDAY, '09:00'), end: at(MONDAY, '10:00') }] });
    expect(s.slice(0, 3)).toEqual(['2030-01-07 08:00', '2030-01-07 10:00', '2030-01-07 10:30']);
  });

  it('una cita de hora irregular deja el siguiente inicio justo al terminar', () => {
    const s = slots({ busy: [{ start: at(MONDAY, '08:00'), end: at(MONDAY, '08:45') }], duration: 45 });
    expect(s[0]).toBe('2030-01-07 08:45');
  });

  it('cambio de día: recorre varias fechas y salta días sin horario', () => {
    const s = slots({ from: '2030-01-06', to: TUESDAY }); // domingo a martes
    expect(s.some((x) => x.startsWith('2030-01-06'))).toBe(false);
    expect(s[0]).toBe('2030-01-07 08:00');
    expect(s.at(-1)).toBe('2030-01-08 17:00');
  });

  it('cambio de día en UTC: una jornada nocturna local cruza la medianoche UTC y sigue siendo del mismo día local', () => {
    const s = slots({ h: [{ weekday: 1, start: '18:00', end: '22:00' }] });
    expect(s.at(-1)).toBe('2030-01-07 21:00');
    expect(workingIntervals([{ weekday: 1, start: '18:00', end: '22:00' }], MONDAY, MONDAY, TZ)[0].end.toISOString()).toBe(
      '2030-01-08T02:00:00.000Z',
    );
  });

  it('no ofrece horarios en el pasado y redondea al siguiente paso', () => {
    expect(slots({ now: at(MONDAY, '09:10') })[0]).toBe('2030-01-07 09:30');
    expect(slots({ now: at(MONDAY, '09:00') })[0]).toBe('2030-01-07 09:30'); // empezar "ahora" ya no vale
  });

  it('un bloqueo de todo el día elimina la disponibilidad', () => {
    expect(slots({ busy: [{ start: at(MONDAY, '00:00'), end: at(TUESDAY, '00:00') }] })).toEqual([]);
  });

  it('spread reparte incluyendo el primero y el último, sin repetir', () => {
    expect(spread([1, 2, 3], 6)).toEqual([1, 2, 3]);
    expect(spread([0, 1, 2, 3, 4, 5, 6], 6)).toEqual([0, 1, 2, 4, 5, 6]);
    expect(spread(Array.from({ length: 11 }, (_, i) => i), 6)).toEqual([0, 2, 4, 6, 8, 10]);
  });

  it('fits valida que la cita entera quede dentro del horario', () => {
    const free = workingIntervals(hours, MONDAY, MONDAY, TZ);
    expect(fits(free, at(MONDAY, '11:00'), at(MONDAY, '12:00'))).toBe(true);
    expect(fits(free, at(MONDAY, '11:30'), at(MONDAY, '12:30'))).toBe(false);
    expect(fits(free, at(MONDAY, '07:30'), at(MONDAY, '08:30'))).toBe(false);
  });
});
