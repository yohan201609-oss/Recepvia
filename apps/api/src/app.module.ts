import { Controller, Get, Module } from '@nestjs/common';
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

@Module({
  imports: [PrismaModule, SchedulingModule],
  controllers: [HealthController],
})
export class AppModule {}
