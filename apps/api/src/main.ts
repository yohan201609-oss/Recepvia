import './env.js';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

// rawBody: la firma X-Hub-Signature-256 de Meta se calcula sobre los bytes exactos del cuerpo.
const app = await NestFactory.create(AppModule, { rawBody: true });
await app.listen(process.env.PORT ?? 3001);
