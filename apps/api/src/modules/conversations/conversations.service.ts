// Recibe mensajes normalizados, los guarda y decide la ruta: opt-out, botón determinista, humano o agente.
import { Injectable, Logger } from '@nestjs/common';
import { formatInTimeZone } from 'date-fns-tz';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import { SchedulingError, SchedulingService, type Slot } from '../scheduling/scheduling.service.js';
import { decodeAction, encodeAction, formatSlot, type Action } from './actions.js';
import { MessengerService, type ConversationContext } from './messenger.service.js';

const OPT_OUT = new Set(['BAJA', 'STOP', 'NO MAS']);
const OPT_IN = 'ALTA';
const DAY = 86_400_000;

/** "No más!" → "NO MAS": mayúsculas, sin tildes ni signos. */
const normalize = (s = '') =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N} ]/gu, '').trim().replace(/\s+/g, ' ').toUpperCase();

@Injectable()
export class ConversationsService {
  private readonly log = new Logger(ConversationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduling: SchedulingService,
    private readonly messenger: MessengerService,
  ) {}

  async handleInbound(msg: InboundMessage, now = new Date()): Promise<void> {
    const clinic = await this.prisma.clinic.findUnique({ where: { waPhoneNumberId: msg.phoneNumberId } });
    if (!clinic) return this.log.warn(`Mensaje para un phone_number_id sin clínica: ${msg.phoneNumberId}`);
    const clinicId = clinic.id;
    const receivedAt = new Date(msg.timestamp);

    // El worker procesa de a uno (concurrencia 1), así que buscar y crear no compite consigo mismo.
    const existing = await this.prisma.patient.findUnique({ where: { clinicId_phone: { clinicId, phone: msg.from } } });
    const patient =
      existing ?? (await this.prisma.patient.create({ data: { clinicId, phone: msg.from, name: msg.profileName, optInAt: receivedAt } }));
    const conversation = await this.prisma.conversation.upsert({
      where: { clinicId_patientId: { clinicId, patientId: patient.id } },
      create: { clinicId, patientId: patient.id, lastInboundAt: receivedAt },
      update: { lastInboundAt: receivedAt },
    });

    try {
      await this.prisma.message.create({
        data: { conversationId: conversation.id, direction: 'IN', type: msg.kind, body: msg.text ?? msg.payload ?? '', waMessageId: msg.waMessageId },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return; // reintento de Meta: ya procesado
      throw e;
    }

    const ctx: ConversationContext = { clinic, patient, conversation };
    if (!existing) await this.reply(ctx, privacyNotice(clinic.name));

    const command = msg.kind === 'text' ? normalize(msg.text) : '';
    if (OPT_OUT.has(command)) {
      await this.prisma.patient.update({ where: { id: patient.id }, data: { optOutAt: now } });
      return this.reply(ctx, `Listo, no te enviaremos más recordatorios. Si cambias de opinión, escribe ${OPT_IN}.`);
    }
    if (command === OPT_IN) {
      await this.prisma.patient.update({ where: { id: patient.id }, data: { optOutAt: null, optInAt: now } });
      return this.reply(ctx, 'Listo, volverás a recibir tus recordatorios de citas.');
    }

    const action = msg.payload ? decodeAction(msg.payload) : null;
    if (action) return this.onAction(ctx, action, now); // los botones funcionan aunque un humano lleve la conversación

    if (conversation.mode === 'HUMAN') return; // el equipo lo ve en el panel (fase 5)
    if (msg.kind === 'unsupported') return this.reply(ctx, 'Por ahora solo puedo leer mensajes de texto. ¿En qué te ayudo?');

    // Texto libre → agente de IA (fase 3).
    this.log.log(`Texto libre sin agente todavía (conversación ${conversation.id})`);
  }

  private async onAction(ctx: ConversationContext, a: Action, now: Date): Promise<void> {
    const clinicId = ctx.clinic.id;
    const patientId = ctx.patient.id;
    const tz = ctx.clinic.timezone;
    try {
      switch (a.action) {
        case 'CONFIRM': {
          const appt = await this.scheduling.confirm(clinicId, { appointmentId: a.appointmentId, patientId }, now);
          return this.reply(ctx, `¡Gracias! Tu cita del ${formatSlot(appt.startsAt, tz)} queda confirmada.`);
        }
        case 'CHANGE': {
          const appt = await this.scheduling.getActiveAppointment(clinicId, { appointmentId: a.appointmentId, patientId });
          const slots = await this.scheduling.findAvailableSlots(
            clinicId,
            {
              serviceId: appt.serviceId,
              professionalId: appt.professionalId,
              dateFrom: formatInTimeZone(now, tz, 'yyyy-MM-dd'),
              dateTo: formatInTimeZone(new Date(+now + 7 * DAY), tz, 'yyyy-MM-dd'),
            },
            now,
          );
          return this.offerSlots(ctx, appt.id, slots, '¿Qué horario te queda mejor?');
        }
        case 'RESCHEDULE': {
          const appt = await this.scheduling.reschedule(clinicId, { appointmentId: a.appointmentId, newStartsAt: a.startsAt, patientId }, now);
          return this.reply(ctx, `Listo, tu cita quedó para el ${formatSlot(appt.startsAt, tz)}.`);
        }
        case 'CANCEL': {
          await this.scheduling.cancel(clinicId, { appointmentId: a.appointmentId, patientId }, now);
          return this.reply(ctx, 'Tu cita fue cancelada. Si quieres agendar otra, escríbenos.');
        }
        case 'WAITLIST': {
          const appt = await this.scheduling.takeWaitlistOffer(clinicId, { entryId: a.entryId, patientId, professionalId: a.professionalId, startsAt: a.startsAt }, now);
          return this.reply(ctx, `¡Listo! Te agendamos para el ${formatSlot(appt.startsAt, tz)}.`);
        }
      }
    } catch (e) {
      if (!(e instanceof SchedulingError)) throw e;
      if (e.code === 'SLOT_TAKEN' && a.action === 'RESCHEDULE')
        return this.offerSlots(ctx, a.appointmentId, e.alternatives, 'Ese horario se acaba de ocupar. Estos siguen libres:');
      if (e.code === 'SLOT_TAKEN' && a.action === 'WAITLIST')
        return this.reply(ctx, 'Lo sentimos, ese espacio ya lo tomó otra persona. Te mantenemos en la lista de espera.');
      return this.reply(ctx, 'No encontré esa cita o ese horario ya no está disponible. ¿Quieres que te comunique con alguien del equipo?');
    }
  }

  private offerSlots(ctx: ConversationContext, appointmentId: string, slots: Slot[], text: string) {
    if (!slots.length) return this.reply(ctx, 'No veo horarios libres en los próximos días. Escríbenos qué día te conviene y te ayudamos.');
    return this.messenger.send(ctx, {
      type: 'list',
      text,
      button: 'Ver horarios',
      rows: [
        ...slots.map((s) => ({
          id: encodeAction({ action: 'RESCHEDULE', appointmentId, startsAt: s.startsAt }),
          title: formatSlot(s.startsAt, ctx.clinic.timezone),
          description: s.professionalName,
        })),
        { id: encodeAction({ action: 'CANCEL', appointmentId }), title: 'Cancelar cita' },
      ],
    }).then(() => undefined);
  }

  private async reply(ctx: ConversationContext, text: string): Promise<void> {
    await this.messenger.send(ctx, { type: 'text', text });
  }
}

// Pendiente de revisión legal antes de producción (CLAUDE.md §11).
const privacyNotice = (clinicName: string) =>
  `Hola, soy el asistente de ${clinicName}. Usamos tus datos solo para gestionar tus citas, conforme a la Ley 172-13. ` +
  'Si no quieres recibir recordatorios, escribe BAJA.';
