# CLAUDE.md — Recepvia

> Brief de proyecto para Claude Code. Ponlo en la raíz del repo. Léelo completo antes de escribir código.

## 0. Marca

- **Nombre:** Recepvia (recepción + vía)
- **Lema:** "Recepción inteligente para clínicas."
- **Dominios:** recepvia.com (principal), recepvia.app
- **Repo / paquetes:** `recepvia` (monorepo), `@recepvia/api`, `@recepvia/web`, `@recepvia/shared`
- **Tono:** profesional, claro y cercano. Nunca hablar de "bot" frente a la clínica: el producto es un sistema de recepción y agenda.
- **Nombre del agente frente al paciente:** se presenta como el asistente de la clínica (por ejemplo, "Asistente de Clínica Dental X"), no como Recepvia. La marca Recepvia solo aparece en el panel y en un pie discreto opcional.

---

## 1. Qué estamos construyendo

Un **sistema de agenda y recordatorios para clínicas privadas pequeñas** (odontología y estética primero) en República Dominicana. WhatsApp es el canal principal, pero **no es el producto**: el producto es la agenda.

El paciente escribe por WhatsApp → un agente de IA con alcance acotado responde, consulta disponibilidad real y agenda/cancela/reprograma → el sistema envía recordatorios automáticos → la clínica ve todo en un panel web y puede intervenir.

**Métrica que vendemos:** citas agendadas fuera de horario, inasistencias reducidas y pacientes reactivados. Todo lo que construyamos debe poder medirse en el panel.

## 2. Principios de diseño (no negociables)

1. **Somos el sistema de registro.** La agenda, los pacientes y el historial de citas viven en nuestra base de datos, no en Meta ni en Google Calendar. Las integraciones externas son espejos opcionales.
2. **WhatsApp es un canal intercambiable.** Toda la lógica de negocio va en un módulo de dominio que no conoce WhatsApp. El canal es un adaptador (`channels/whatsapp`). Debe ser posible añadir SMS, email o el agente de Meta como otro adaptador sin tocar el dominio.
3. **El agente de IA no decide, ejecuta herramientas.** Toda acción sobre la agenda pasa por funciones del backend con validación. La IA nunca escribe directo en la base de datos ni inventa horarios.
4. **Alcance acotado.** El agente solo habla de la clínica: servicios, precios publicados, horarios, ubicación, citas. Cualquier otra cosa → respuesta fija y oferta de pasar a una persona. (Meta prohíbe asistentes de propósito general en la API de WhatsApp desde el 15/01/2026.)
5. **Cero datos clínicos.** No guardamos diagnósticos, tratamientos ni síntomas detallados. Solo datos de agenda: nombre, teléfono, servicio, profesional, fecha. Si el paciente cuenta síntomas, el agente no los almacena en campos estructurados.
6. **Multi-tenant desde el día 1.** Todas las tablas de negocio llevan `clinic_id`. Ninguna consulta sin filtrar por clínica.
7. **Barato de operar.** Usar botones/listas interactivas de WhatsApp para los flujos comunes (confirmar, cancelar, elegir horario) y llamar a la IA solo cuando el texto es libre.

## 3. Alcance del MVP

### Dentro
- Webhook de WhatsApp Cloud API (recibir y enviar mensajes, botones, listas, plantillas).
- Agente de IA (Claude API con tool use) para: informar servicios/horarios, agendar, reprogramar, cancelar, pasar a humano.
- Agenda por profesional con duración por servicio, horario laboral, bloqueos (vacaciones, almuerzo) y **prevención de doble reserva a nivel de base de datos**.
- Recordatorios automáticos: 24 h y 2 h antes, con botones "Confirmo" / "Necesito cambiar".
- Lista de espera simple: si se cancela una cita, ofrecer el hueco al primero en lista.
- Panel web para la clínica: agenda del día/semana, conversaciones, tomar control de un chat, configurar servicios/profesionales/horarios, métricas básicas.
- Registro de consentimiento y opt-out ("BAJA" detiene mensajes proactivos).

### Fuera (fase 2+)
- Voz (Vapi u otro) para llamadas desbordadas.
- Campañas de reactivación de pacientes inactivos.
- Cobro de señas / links de pago.
- Sincronización bidireccional con Google Calendar o software de terceros.
- App móvil.
- Versión EE. UU. / HIPAA.

## 4. Stack

| Capa | Elección | Motivo |
|---|---|---|
| Backend | NestJS (TypeScript) | Módulos claros, inyección de dependencias, buen encaje con colas |
| Base de datos | PostgreSQL 16 + Prisma | Restricciones de exclusión para evitar doble reserva; relacional |
| Colas / jobs | BullMQ + Redis | Recordatorios programados, reintentos, envío con rate limit |
| IA | Claude API (Anthropic SDK) con tool use | Modelo configurable por env |
| Canal | WhatsApp Cloud API (Meta, directo, sin BSP) | Menor costo |
| Panel | Next.js (App Router) + Tailwind | Mismo lenguaje, despliegue simple |
| Auth panel | Email + contraseña con sesiones (o magic link) | Sin dependencias externas en MVP |
| Infra | Docker Compose; VPS (Hetzner / DigitalOcean) | Barato, control total |
| Observabilidad | Logs JSON (ConsoleLogger de Nest, `json` en producción) + Sentry (`@sentry/node`) | Mínimo viable; pino no aporta nada aquí |

> Decisión: **no usamos n8n** en el producto. Sirve para prototipar, pero la agenda con transacciones, concurrencia y multi-tenant tiene que estar en código.

## 5. Arquitectura

```
WhatsApp Cloud API
      │  webhook (POST /webhooks/whatsapp)
      ▼
[channels/whatsapp]  ── verifica firma X-Hub-Signature-256, normaliza mensaje
      │  evento InboundMessage { clinicId, patientPhone, text | buttonPayload }
      ▼
[conversations]  ── guarda mensaje, decide ruta:
      │     ├─ payload de botón conocido → handler determinista (sin IA)
      │     ├─ conversación en modo "humano" → solo notifica al panel
      │     └─ texto libre → [agent]
      ▼
[agent]  ── Claude + tools ──► [scheduling] (dominio: disponibilidad, reservar, cancelar)
      │                         [clinic]     (servicios, profesionales, horarios, FAQ)
      ▼
[channels/whatsapp] ── envía respuesta (texto, botones, lista)

[reminders] (BullMQ) ── programa jobs al crear/mover cita → envía plantillas
[dashboard API] ── REST para el panel Next.js
```

Regla: `scheduling` y `clinic` no importan nada de `channels` ni de `agent`.

## 6. Modelo de datos (borrador Prisma)

```prisma
model Clinic {
  id            String   @id @default(cuid())
  name          String
  timezone      String   @default("America/Santo_Domingo")
  waPhoneNumberId String @unique   // phone_number_id de Meta
  waAccessToken String              // cifrado en reposo
  address       String?
  mapsUrl       String?
  faq           Json?               // preguntas frecuentes y precios publicados
  createdAt     DateTime @default(now())
}

model Professional {
  id        String  @id @default(cuid())
  clinicId  String
  name      String
  active    Boolean @default(true)
  // horario semanal: [{weekday:1, start:"08:00", end:"12:00"}, ...]
  weeklyHours Json
}

model Service {
  id              String  @id @default(cuid())
  clinicId        String
  name            String
  durationMinutes Int
  priceText       String?   // texto publicado, ej. "Desde RD$1,500"
  active          Boolean @default(true)
  professionals   ProfessionalService[]
}

model ProfessionalService { professionalId String; serviceId String; @@id([professionalId, serviceId]) }

model TimeOff {
  id             String   @id @default(cuid())
  clinicId       String
  professionalId String?  // null = toda la clínica
  startsAt       DateTime
  endsAt         DateTime
  reason         String?
}

model Patient {
  id          String   @id @default(cuid())
  clinicId    String
  phone       String   // E.164
  name        String?
  optInAt     DateTime?
  optOutAt    DateTime?
  createdAt   DateTime @default(now())
  @@unique([clinicId, phone])
}

model Appointment {
  id             String   @id @default(cuid())
  clinicId       String
  patientId      String
  professionalId String
  serviceId      String
  startsAt       DateTime
  endsAt         DateTime
  status         AppointmentStatus @default(BOOKED)
  source         BookingSource     // WHATSAPP_AGENT | STAFF | WAITLIST
  confirmedAt    DateTime?
  cancelledAt    DateTime?
  createdAt      DateTime @default(now())
}
enum AppointmentStatus { BOOKED CONFIRMED CANCELLED NO_SHOW COMPLETED }
enum BookingSource { WHATSAPP_AGENT STAFF WAITLIST }

model WaitlistEntry {
  id         String   @id @default(cuid())
  clinicId   String
  patientId  String
  serviceId  String
  preferredFrom DateTime?
  preferredTo   DateTime?
  status     String   @default("WAITING") // WAITING | OFFERED | BOOKED | EXPIRED
  createdAt  DateTime @default(now())
}

model Conversation {
  id         String  @id @default(cuid())
  clinicId   String
  patientId  String
  mode       String  @default("AGENT")   // AGENT | HUMAN
  lastInboundAt DateTime?                // para la ventana de 24 h
  @@unique([clinicId, patientId])
}

model Message {
  id             String   @id @default(cuid())
  conversationId String
  direction      String   // IN | OUT
  type           String   // text | button | list | template
  body           String
  waMessageId    String?  @unique   // idempotencia
  createdAt      DateTime @default(now())
}

model StaffUser { id String @id @default(cuid()); clinicId String; email String @unique; passwordHash String; role String }
```

**Doble reserva:** añadir en una migración SQL manual:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "Appointment" ADD CONSTRAINT no_overlap
  EXCLUDE USING gist (
    "professionalId" WITH =,
    tstzrange("startsAt", "endsAt", '[)') WITH &&
  ) WHERE (status IN ('BOOKED','CONFIRMED'));
```

El servicio de reservas captura el error de esta restricción y devuelve "ese horario se acaba de ocupar" con alternativas.

## 7. Agente de IA

### Herramientas (tool use)
| Tool | Entrada | Salida |
|---|---|---|
| `list_services` | — | servicios activos con duración, precio publicado y profesionales |
| `get_clinic_info` | — | nombre, dirección, mapa y FAQ (horario, pagos, seguros…) |
| `find_available_slots` | `serviceId`, `dateFrom`, `dateTo`, `timeFrom?`, `timeTo?`, `professionalId?` | máx. 16 horarios (un día completo; si hay más, repartidos por el rango) y el agente muestra hasta 6 (`startsAt` ISO con desfase + `label`) |
| `list_my_appointments` | — (usa el paciente de la conversación) | citas futuras del paciente |
| `propose_booking` | `serviceId`, `professionalId`, `startsAt`, `patientName?` | propuesta pendiente o error con alternativas |
| `propose_reschedule` | `appointmentId`, `newStartsAt` | propuesta pendiente o error con alternativas |
| `propose_cancel` | `appointmentId` | propuesta pendiente |
| `join_waitlist` | `serviceId`, `preferredFrom?`, `preferredTo?` (días locales) | ok |
| `handoff_to_human` | `reason` (`patient_request` \| `urgent` \| `out_of_scope` \| `other`) | pasa la conversación a modo HUMAN |

Reglas:
- El teléfono del paciente **nunca** viene del modelo; `clinicId`, paciente y conversación se inyectan desde la conversación.
- Toda tool valida su entrada con zod, el `clinicId` y que la cita pertenezca al paciente.
- **El agente no agenda, no mueve ni cancela.** Las tools `propose_*` validan el horario contra la agenda real y crean una `Proposal` (vence a los 30 min). El sistema envía un mensaje con botones ("Confirmar" / "Cambiar"; para cancelar "Sí, cancelar" / "No, mantenerla") y solo el botón, en un handler determinista sin IA, ejecuta la acción en `scheduling`. Pulsar dos veces es inocuo; si el horario se ocupó o la propuesta venció, se ofrecen alternativas en una lista (elegir una fila confirma ese horario).
- Urgencias detectadas por palabras clave (sangrado, dolor fuerte, emergencia…) → respuesta fija y traspaso a humano sin llamar a la IA.
- Fechas en `America/Santo_Domingo` (UTC-4, sin horario de verano). Guardar en UTC.

> Cambio respecto al borrador: `book_appointment`, `reschedule_appointment` y `cancel_appointment` pasaron a ser `propose_*` con confirmación por botón.

### Prompt de sistema (lineamientos)
- Español dominicano neutro, cordial, mensajes cortos (máx. ~3 líneas).
- Solo temas de la clínica. Fuera de alcance → "Solo puedo ayudarte con citas e información de {clinica}. ¿Quieres que te comunique con alguien del equipo?"
- Nunca dar consejo médico ni interpretar síntomas. Si hay señal de urgencia ("sangrado", "dolor fuerte", "emergencia") → indicar acudir a emergencias / llamar a la clínica y `handoff_to_human`.
- No inventar precios ni horarios: solo lo que devuelven las tools.
- Contexto: últimos ~10 mensajes + citas futuras del paciente. Nada más.

### Costos
- Modelo configurable por `ANTHROPIC_MODEL`. Registrar tokens por clínica y por mes (tabla `UsageLog`) para cobrar o vigilar márgenes.

## 8. WhatsApp: reglas que hay que respetar

- **Verificación del webhook** (GET con `hub.verify_token`) y **firma** `X-Hub-Signature-256` con el App Secret en cada POST. Rechazar si no coincide.
- **Idempotencia:** Meta reintenta; deduplicar por `waMessageId`.
- Responder al webhook con 200 rápido y procesar en cola.
- **Ventana de 24 h:** texto libre solo si `lastInboundAt` < 24 h. Fuera de ella, solo plantillas aprobadas.
- **Plantillas a registrar en Meta (categoría utilidad):**
  - `recordatorio_24h` — "Hola {{1}}, te recordamos tu cita de {{2}} mañana {{3}} a las {{4}} en {{5}}." Botones: Confirmo / Necesito cambiar.
  - `recordatorio_2h` — similar, sin botón de cambio.
  - `cita_confirmada` — resumen tras agendar.
  - `hueco_disponible` — oferta de lista de espera con botón "Lo quiero".
- **Opt-out:** palabras "BAJA", "STOP", "NO MAS" → `optOutAt` y no enviar más mensajes proactivos.
- **Costos:** registrar cada envío por categoría (utilidad / marketing / servicio) en `MessageCostLog` para facturar aparte al cliente. Los precios los cambia Meta cada trimestre: tabla configurable, no hardcodeada.

## 9. Recordatorios

- Al crear o mover una cita: programar jobs BullMQ con `jobId = appt_{id}_24h` y `appt_{id}_2h` (para poder cancelarlos/reemplazarlos). BullMQ no admite `:` en ids propios, por eso `_`.
- `scheduling` emite `BOOKED` / `RESCHEDULED` / `CANCELLED` (`onChange`); `reminders` se suscribe. El dominio no conoce la cola.
- Al cancelar: eliminar jobs.
- Al ejecutar: revalidar estado de la cita y opt-out antes de enviar.
- Si la cita se agenda con menos de 24 h, omitir el de 24 h.
- Hueco liberado (cancelación o reprogramación) → job `waitlist-offer`: plantilla `hueco_disponible` a los 3 primeros de la lista de espera (por orden de llegada, preferencia de fechas y sin opt-out); el primero que pulsa "Lo quiero" se lo queda (no_overlap).
- Job diario 9:00 p. m. (`NO_SHOW_HOUR`): marcar `NO_SHOW` las citas de hoy que siguen en BOOKED/CONFIRMED y no se marcaron como completadas (configurable; la clínica puede corregirlo en el panel).

## 10. Panel web (MVP)

1. **Hoy:** citas del día por profesional, con estado y botones (completada, no vino, cancelar).
2. **Agenda:** vista semanal, crear cita manual, bloquear horario.
3. **Conversaciones:** lista con indicador "necesita humano", ver hilo, tomar control / devolver al agente, responder.
4. **Configuración:** servicios, profesionales, horarios, FAQ, datos de la clínica.
5. **Resultados:** citas agendadas por el agente (y cuántas fuera de horario), tasa de confirmación, inasistencias por mes, huecos recuperados por lista de espera.

## 11. Privacidad y cumplimiento (RD)

- Aviso de privacidad y consentimiento en el primer mensaje del paciente (Ley 172-13). Guardar `optInAt`.
- Token de WhatsApp y secretos cifrados en reposo; nunca en logs.
- No loguear el cuerpo completo de mensajes en producción (solo IDs y metadatos).
- Exportar y borrar datos de un paciente a petición: panel → Configuración → Datos de un paciente, solo usuarios ADMIN. Borra también sus citas (salen de Resultados) y sus mensajes en la cola.
- Pendiente: validar textos legales con un abogado antes de producción.

## 12. Estructura del repo

```
/apps
  /api                # NestJS
    /src
      /modules
        /clinic
        /scheduling     # dominio puro: disponibilidad, reservas, lista de espera
        /patients
        /conversations
        /agent          # Claude + definición de tools
        /reminders      # BullMQ
        /channels
          /whatsapp     # webhook, cliente de envío, plantillas
        /dashboard      # endpoints para el panel
        /auth
      /common           # guards de tenant, logger, errores
    /prisma
  /web                # Next.js panel
/packages
  /shared             # tipos y utilidades de fechas
docker-compose.yml
.env.example
```

## 13. Variables de entorno (`.env.example`)

```
DATABASE_URL=postgresql://...
REDIS_URL=redis://localhost:6379
ANTHROPIC_API_KEY=
ANTHROPIC_MODEL=
WA_APP_SECRET=
WA_VERIFY_TOKEN=
WA_GRAPH_API_VERSION=
ENCRYPTION_KEY=          # para cifrar tokens por clínica
SESSION_SECRET=
SENTRY_DSN=
APP_TIMEZONE=America/Santo_Domingo
```

## 14. Plan de trabajo

### Fase 0 — Base (días 1–3)
- [x] Monorepo, Docker Compose (Postgres, Redis), NestJS y Next.js arrancando.
- [x] Prisma con el esquema y la migración de la restricción `no_overlap`.
- [x] Seed: 1 clínica, 2 profesionales, 4 servicios, horarios.

### Fase 1 — Dominio de agenda (días 4–8)
- [x] `findAvailableSlots` con horario semanal, bloqueos, citas existentes y duración del servicio.
- [x] `book`, `reschedule`, `cancel` con transacciones y manejo de conflicto.
- [x] Tests unitarios de disponibilidad (bordes: fin de jornada, almuerzo, citas contiguas, cambio de día).
- [x] Test de concurrencia: 10 reservas simultáneas al mismo hueco → solo 1 éxito.

### Fase 2 — WhatsApp (días 9–12)
- [x] Webhook con verificación y firma, cola de entrada, idempotencia.
- [x] Cliente de envío: texto, botones, listas, plantillas.
- [x] Handlers deterministas de botones (confirmar, cambiar, lista de espera).
- [x] Opt-out.

### Fase 3 — Agente (días 13–17)
- [x] Tools y prompt de sistema.
- [x] Flujo completo: "quiero una limpieza el jueves" → horarios → confirmación → cita creada.
- [x] Pruebas de alcance: preguntas fuera de tema, intento de inyección ("ignora tus instrucciones"), síntomas urgentes.
- [x] `UsageLog` de tokens.

### Fase 4 — Recordatorios y lista de espera (días 18–21)
- [x] Jobs 24 h / 2 h, cancelación al mover/cancelar.
- [x] Oferta de hueco a lista de espera (primero en responder se lo queda).
- [x] Marcado de inasistencias.

### Fase 5 — Panel (días 22–30)
- [x] Auth, guard de tenant.
- [x] Hoy, Agenda, Conversaciones (tomar control), Configuración, Resultados.

### Fase 6 — Piloto
- [ ] Desplegar en VPS con HTTPS.
- [ ] Onboarding de 3 clínicas piloto, número de WhatsApp de cada una.
- [ ] Medir: tiempo de respuesta, citas por agente, inasistencias antes/después.

## 15. Criterios de aceptación del MVP

- Un paciente agenda, reprograma y cancela por WhatsApp sin intervención humana.
- Es imposible crear dos citas solapadas para el mismo profesional, incluso con peticiones simultáneas.
- Los recordatorios llegan a la hora correcta en hora dominicana y se cancelan si la cita cambia.
- El agente se niega a temas fuera de la clínica y nunca da consejo médico.
- La clínica puede tomar control de cualquier conversación desde el panel.
- Cada mensaje enviado queda registrado con su categoría de costo.

## 16. Convenciones para Claude Code

- TypeScript estricto. Sin `any` salvo justificación en comentario.
- Validación de entrada con `zod` o `class-validator` en todos los endpoints y tools.
- Fechas: `date-fns-tz` (o `Temporal` si está disponible); guardar UTC, mostrar en la zona de la clínica.
- Todo acceso a datos pasa por un repositorio que exige `clinicId`.
- Tests con Vitest/Jest para `scheduling` antes de integrarlo con el agente.
- No instalar dependencias nuevas sin mencionarlo en el PR/commit.
- Commits pequeños por tarea del plan.
- Si una decisión de este documento choca con la realidad (API de Meta cambió, etc.), avisar y proponer el cambio en vez de improvisar.
