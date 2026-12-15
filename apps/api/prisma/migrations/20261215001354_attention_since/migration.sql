-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "attentionSince" TIMESTAMP(3);

-- Las que ya están en modo HUMAN quedan pendientes: no se puede saber si alguien del equipo ya respondió
-- (el último mensaje OUT puede ser del agente tras el traspaso). Responder o devolverla al agente las limpia.
UPDATE "Conversation" SET "attentionSince" = COALESCE("lastInboundAt", now()) WHERE mode = 'HUMAN';
