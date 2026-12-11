# API + workers de recordatorios. Se construye desde la ra√≠z: docker build -f apps/api/Dockerfile .
# ponytail: imagen con dependencias de desarrollo (prisma CLI y tsx) para migrar al arrancar y poder correr
# tsx prisma/create-clinic.ts / create-staff.ts dentro del contenedor; separar si el tama√±o llega a importar.
FROM node:24-alpine
RUN apk add --no-cache openssl && corepack enable
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json apps/api/
RUN pnpm install --frozen-lockfile --filter @recepvia/api
COPY apps/api apps/api
WORKDIR /app/apps/api
# prisma.config.ts exige DATABASE_URL incluso para generar; aqu√≠ no se conecta a nada.
RUN DATABASE_URL=postgresql://build@localhost/build pnpm exec prisma generate && pnpm build
# Binarios de node_modules en el PATH: en runtime se llama a prisma/tsx directamente, sin pnpm
# (pnpm exec intentarÌa reinstalar dependencias y corepack descargarÌa pnpm en cada arranque).
ENV NODE_ENV=production PATH=/app/apps/api/node_modules/.bin:$PATH
USER node
EXPOSE 3001
CMD ["sh", "-c", "prisma migrate deploy && exec node dist/main.js"]
