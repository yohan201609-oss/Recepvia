// Información pública de la clínica: servicios, precios publicados, horario, ubicación y FAQ.
// Dominio puro: no conoce canales ni el agente, y toda consulta filtra por clinicId.
import { Injectable, Module } from '@nestjs/common';
import { PrismaService } from '../../prisma.service.js';

export type ServiceInfo = { id: string; name: string; durationMinutes: number; price: string | null; professionals: { id: string; name: string }[] };
export type ClinicInfo = { name: string; timezone: string; address: string | null; mapsUrl: string | null; faq: Record<string, string> };

@Injectable()
export class ClinicService {
  constructor(private readonly prisma: PrismaService) {}

  async getInfo(clinicId: string): Promise<ClinicInfo> {
    const c = await this.prisma.clinic.findUniqueOrThrow({
      where: { id: clinicId },
      select: { name: true, timezone: true, address: true, mapsUrl: true, faq: true },
    });
    return { name: c.name, timezone: c.timezone, address: c.address, mapsUrl: c.mapsUrl, faq: faqOf(c.faq) };
  }

  async listServices(clinicId: string): Promise<ServiceInfo[]> {
    const services = await this.prisma.service.findMany({
      where: { clinicId, active: true },
      include: { professionals: { where: { professional: { clinicId, active: true } }, select: { professional: { select: { id: true, name: true } } } } },
      orderBy: { name: 'asc' },
    });
    return services.map((s) => ({
      id: s.id,
      name: s.name,
      durationMinutes: s.durationMinutes,
      price: s.priceText,
      professionals: s.professionals.map((p) => p.professional),
    }));
  }
}

/** La FAQ es un objeto { tema: texto }. Se descarta lo que no sea texto (se edita desde el panel en la fase 5). */
function faqOf(faq: unknown): Record<string, string> {
  if (!faq || typeof faq !== 'object' || Array.isArray(faq)) return {};
  return Object.fromEntries(Object.entries(faq).filter((e): e is [string, string] => typeof e[1] === 'string'));
}

@Module({ providers: [ClinicService], exports: [ClinicService] })
export class ClinicModule {}
