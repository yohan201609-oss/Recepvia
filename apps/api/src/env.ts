// Importar primero en main.ts: los imports ESM se evalúan en orden, así el .env está cargado antes de los módulos.
import { existsSync } from 'node:fs';

// En desarrollo el .env vive en la raíz del monorepo; en producción las variables vienen del entorno.
if (existsSync('../../.env')) process.loadEnvFile('../../.env');
