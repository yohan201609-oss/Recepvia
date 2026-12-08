import { Controller, Get, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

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
  controllers: [HealthController],
  providers: [PrismaService],
})
export class AppModule {}
