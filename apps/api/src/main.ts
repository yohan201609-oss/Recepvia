import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

// En desarrollo el .env vive en la raíz del monorepo; en producción las variables vienen del entorno.
if (existsSync('../../.env')) process.loadEnvFile('../../.env');

const app = await NestFactory.create(AppModule);
await app.listen(process.env.PORT ?? 3001);
