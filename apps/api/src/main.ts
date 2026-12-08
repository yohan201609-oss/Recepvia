import './env.js';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';

// rawBody: la firma X-Hub-Signature-256 de Meta se calcula sobre los bytes exactos del cuerpo.
const app = await NestFactory.create(AppModule, { rawBody: true });
app.useGlobalPipes(new StandardSchemaValidationPipe()); // valida @Body({ schema }) / @Query({ schema }) con zod
await app.listen(process.env.PORT ?? 3001);
