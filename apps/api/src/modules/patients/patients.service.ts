// Derechos del paciente (Ley 172-13): exportar todo lo que guardamos de él y borrarlo a petición.
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { Queue } from 'bullmq';
import { formatInTimeZone } from 'date-fns-tz';
import { normalizePhone } from '../../common/phone.js';
import { INBOUND_QUEUE } from '../../common/queues.js';
import { PrismaService } from '../../prisma.service.js';
import type { InboundMessage } from '../channels/whatsapp/webhook.js';
import { SchedulingService } from '../scheduling/scheduling.service.js';

const STATUS = { BOOKED: 'agendada', CONFIRMED: 'confirmada', CANCELLED: 'cancelada', NO_SHOW: 'no vino', COMPLETED: 'completada' } as const;
const SOURCE = { WHATSAPP_AGENT: 'WhatsApp', STAFF: 'recepción', WAITLIST: 'lista de espera' } as const;
const PROPOSAL = { BOOK: 'agendar', RESCHEDULE: 'mover', CANCEL: 'cancelar' } as const;

@Injectable()
export class PatientsService {
  private readonly log = new Logger(PatientsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly scheduling: SchedulingService,
    @InjectQueue(INBOUND_QUEUE) private readonly inbound: Queue<InboundMessage>,
  ) {}

  async findByPhone(clinicId: string, rawPhone: string): Promise<{ id: string }> {
    const phone = normalizePhone(rawPhone);
    const patient = phone && (await this.prisma.patient.findUnique({ where: { clinicId_phone: { clinicId, phone } }, select: { id: true } }));
    if (!patient) throw new NotFoundException('No hay ningún paciente con ese teléfono');
    return patient;
  }

  /** Copia legible para entregar al paciente: claves en español y fechas en hora de la clínica. */
  async export(clinicId: string, id: string, now = new Date()) {
    const p = await this.prisma.patient.findFirst({
      where: { id, clinicId },
      include: {
        clinic: { select: { name: true, timezone: true } },
        appointments: { include: { service: { select: { name: true } }, professional: { select: { name: true } } }, orderBy: { startsAt: 'asc' } },
        waitlist: { include: { service: { select: { name: true } } }, orderBy: { createdAt: 'asc' } },
        conversations: { include: { messages: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } } },
        proposals: { orderBy: { createdAt: 'asc' } },
      },
    });
    if (!p) throw new NotFoundException('Paciente no encontrado');
    const date = (d: Date | null) => d && formatInTimeZone(d, p.clinic.timezone, 'yyyy-MM-dd HH:mm');
    return {
      clinica: p.clinic.name,
      generado: date(now),
      zonaHoraria: p.clinic.timezone,
      paciente: { nombre: p.name, telefono: p.phone, registrado: date(p.createdAt), avisoDePrivacidad: date(p.optInAt), bajaDeRecordatorios: date(p.optOutAt) },
      citas: p.appointments.map((a) => ({
        fecha: date(a.startsAt),
        servicio: a.service.name,
        profesional: a.professional.name,
        estado: STATUS[a.status],
        origen: SOURCE[a.source],
        creada: date(a.createdAt),
        confirmada: date(a.confirmedAt),
        cancelada: date(a.cancelledAt),
      })),
      listaDeEspera: p.waitlist.map((w) => ({ servicio: w.service.name, desde: date(w.preferredFrom), hasta: date(w.preferredTo), creada: date(w.createdAt) })),
      solicitudesPorWhatsApp: p.proposals.map((s) => ({ tipo: PROPOSAL[s.kind], horario: date(s.startsAt), nombreIndicado: s.patientName, creada: date(s.createdAt) })),
      mensajes: p.conversations.flatMap((c) => c.messages.map((m) => ({ fecha: date(m.createdAt), de: m.direction === 'IN' ? 'paciente' : 'clínica', texto: m.body }))),
    };
  }

  /**
   * Borra al paciente y todo lo suyo, sin vuelta atrás. Sus citas futuras se cancelan antes, para quitar los
   * recordatorios y ofrecer el hueco. Quedan los registros de costo y de uso, que no lo identifican.
   */
  async erase(clinicId: string, id: string, userId: string, now = new Date()): Promise<void> {
    const patient = await this.prisma.patient.findFirst({ where: { id, clinicId }, select: { phone: true, clinic: { select: { waPhoneNumberId: true } } } });
    if (!patient) throw new NotFoundException('Paciente no encontrado');
    await this.purgeQueue(patient.clinic.waPhoneNumberId, patient.phone);

    const where = { patientId: id, clinicId };
    await this.prisma.waitlistEntry.deleteMany({ where }); // antes de cancelar: que no se le ofrezca su propio hueco
    const future = await this.prisma.appointment.findMany({ where: { ...where, startsAt: { gt: now }, status: { in: ['BOOKED', 'CONFIRMED'] } }, select: { id: true } });
    for (const a of future) await this.scheduling.cancel(clinicId, { appointmentId: a.id, patientId: id }, now);

    await this.prisma.$transaction([
      this.prisma.proposal.deleteMany({ where }),
      this.prisma.message.deleteMany({ where: { conversation: where } }),
      this.prisma.conversation.deleteMany({ where }),
      this.prisma.waitlistEntry.deleteMany({ where }),
      this.prisma.appointment.deleteMany({ where }),
      this.prisma.patient.delete({ where: { id, clinicId } }),
    ]);
    this.log.log(`Paciente ${id} borrado a petición (clínica ${clinicId}, usuario ${userId})`);
  }

  /** La cola guarda una semana los mensajes recibidos, con teléfono y texto. */
  private async purgeQueue(phoneNumberId: string, phone: string) {
    // ponytail: recorre toda la cola; con mucho volumen, indexar por teléfono o conservar menos tiempo.
    const jobs = await this.inbound.getJobs(['completed', 'failed', 'waiting', 'delayed', 'prioritized']);
    for (const job of jobs) if (job?.data.from === phone && job.data.phoneNumberId === phoneNumberId) await job.remove();
  }
}
