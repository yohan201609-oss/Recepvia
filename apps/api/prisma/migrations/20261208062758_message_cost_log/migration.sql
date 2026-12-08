-- CreateTable
CREATE TABLE "MessageCostLog" (
    "id" TEXT NOT NULL,
    "clinicId" TEXT NOT NULL,
    "waMessageId" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "template" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MessageCostLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MessageCostLog_waMessageId_key" ON "MessageCostLog"("waMessageId");

-- CreateIndex
CREATE INDEX "MessageCostLog_clinicId_createdAt_idx" ON "MessageCostLog"("clinicId", "createdAt");

-- AddForeignKey
ALTER TABLE "MessageCostLog" ADD CONSTRAINT "MessageCostLog_clinicId_fkey" FOREIGN KEY ("clinicId") REFERENCES "Clinic"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
