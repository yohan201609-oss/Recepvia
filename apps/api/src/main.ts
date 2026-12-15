import './env.js';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { AppLogger, initSentry } from './common/logger.js';

// rawBody: la firma X-Hub-Signature-256 de Meta se calcula sobre los bytes exactos del cuerpo.
initSentry();
const app = await NestFactory.create(AppModule, { rawBody: true, logger: new AppLogger({ json: process.env.NODE_ENV === 'production' }) });
app.useGlobalPipes(new StandardSchemaValidationPipe()); // valida @Body({ schema }) / @Query({ schema }) con zod
await app.listen(process.env.PORT ?? 3001);
