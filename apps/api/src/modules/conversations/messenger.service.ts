// Envío de respuestas: aplica la ventana de 24 h, descifra el token y registra el mensaje y su categoría de costo.
import { Injectable } from '@nestjs/common';
import { decrypt } from '../../common/crypto.js';
import type { Clinic, Conversation, Patient } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma.service.js';
import { WhatsAppClient, type OutboundContent } from '../channels/whatsapp/whatsapp.client.js';

export type ConversationContext = { clinic: Clinic; patient: Patient; conversation: Conversation };

export const WINDOW_MS = 24 * 3_600_000;

/** Texto libre fuera de la ventana de 24 h: WhatsApp solo admite plantillas. */
export class OutsideWindowError extends Error {
  constructor() {
    super('Fuera de la ventana de 24 h: solo se pueden enviar plantillas');
  }
}

@Injectable()
export class MessengerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsAppClient,
  ) {}

  async send(ctx: ConversationContext, content: OutboundContent, now = new Date()): Promise<string> {
    const last = ctx.conversation.lastInboundAt;
    if (content.type !== 'template' && (!last || +now - +last >= WINDOW_MS))
      throw new OutsideWindowError();

    const waMessageId = await this.whatsapp.send(
      { phoneNumberId: ctx.clinic.waPhoneNumberId, accessToken: decrypt(ctx.clinic.waAccessToken) },
      ctx.patient.phone,
      content,
    );
    const isTemplate = content.type === 'template';
    await this.prisma.$transaction([
      this.prisma.message.create({
        data: {
          conversationId: ctx.conversation.id,
          direction: 'OUT',
          type: content.type === 'buttons' ? 'button' : content.type,
          body: isTemplate ? `${content.name}: ${content.params.join(' | ')}` : content.text,
          waMessageId,
        },
      }),
      this.prisma.messageCostLog.create({
        data: {
          clinicId: ctx.clinic.id,
          waMessageId,
          category: isTemplate ? content.category : 'SERVICE',
          template: isTemplate ? content.name : null,
        },
      }),
    ]);
    return waMessageId;
  }
}
