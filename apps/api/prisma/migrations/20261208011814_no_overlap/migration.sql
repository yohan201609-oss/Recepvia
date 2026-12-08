-- Prevención de doble reserva a nivel de base de datos (CLAUDE.md §6).
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "Appointment" ADD CONSTRAINT appointment_valid_range
  CHECK ("endsAt" > "startsAt");

ALTER TABLE "Appointment" ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (
    "professionalId" WITH =,
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  ) WHERE (status IN ('BOOKED', 'CONFIRMED'));
