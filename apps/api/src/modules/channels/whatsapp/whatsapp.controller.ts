import { InjectQueue } from '@nestjs/bullmq';
import {
  Controller, ForbiddenException, Get, Header, Headers, HttpCode, Post, Query, Req, UnauthorizedException, type RawBodyRequest,
} from '@nestjs/common';
import type { Queue } from 'bullmq';
import type { Request } from 'express';
import { INBOUND_QUEUE } from '../../../common/queues.js';
import { isValidSignature, parseWebhook, type InboundMessage } from './webhook.js';

@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  constructor(@InjectQueue(INBOUND_QUEUE) private readonly inbound: Queue<InboundMessage>) {}

  /** Verificación de suscripción de Meta: devuelve el challenge en texto plano. */
  @Get()
  @Header('Content-Type', 'text/plain')
  verify(@Query('hub.mode') mode?: string, @Query('hub.verify_token') token?: string, @Query('hub.challenge') challenge?: string) {
    const expected = process.env.WA_VERIFY_TOKEN;
    if (mode !== 'subscribe' || !expected || token !== expected) throw new ForbiddenException();
    return challenge ?? '';
  }

  /** Valida la firma, encola y responde 200 enseguida. El procesamiento va en la cola. */
  @Post()
  @HttpCode(200)
  async receive(@Req() req: RawBodyRequest<Request>, @Headers('x-hub-signature-256') signature?: string) {
    if (!req.rawBody || !isValidSignature(req.rawBody, signature, process.env.WA_APP_SECRET ?? '')) throw new UnauthorizedException();
    const messages = parseWebhook(req.body);
    // Meta reintenta: el jobId deduplica en la cola mientras el job exista; la base de datos (Message.waMessageId) es la barrera final.
    await this.inbound.addBulk(messages.map((m) => ({ name: 'message', data: m, opts: { jobId: m.waMessageId.replaceAll(':', '_') } })));
    return 'ok';
  }
}
