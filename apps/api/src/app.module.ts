import { BullModule } from '@nestjs/bullmq';
import { Controller, Get, Module } from '@nestjs/common';
import { Redis } from 'ioredis';
import { AuthModule } from './modules/auth/auth.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { WhatsAppModule } from './modules/channels/whatsapp/whatsapp.module.js';
import { ConversationsModule } from './modules/conversations/conversations.module.js';
import { RemindersModule } from './modules/reminders/reminders.module.js';
import { SchedulingModule } from './modules/scheduling/scheduling.module.js';
import { PrismaModule, PrismaService } from './prisma.service.js';

@Controller('health')
class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { ok: true };
  }
}

const WEEK_S = 7 * 86_400;

@Module({
  imports: [
    PrismaModule,
    BullModule.forRoot({
      // BullMQ 6 en ESM pide un cliente ya creado. maxRetriesPerRequest: null lo exigen los workers.
      connection: new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: null }),
      // Sin reintentos automáticos: el mensaje ya quedó guardado y un reintento lo saltaría como duplicado.
      // Los jobs se conservan una semana: deduplican reintentos de Meta y los fallidos quedan para revisar.
      defaultJobOptions: { attempts: 1, removeOnComplete: { age: WEEK_S }, removeOnFail: { age: WEEK_S } },
    }),
    SchedulingModule,
    WhatsAppModule,
    ConversationsModule,
    RemindersModule,
    AuthModule,
    DashboardModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}
