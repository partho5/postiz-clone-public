-- CreateTable
CREATE TABLE "AiVideoEditStage" (
    "id" TEXT NOT NULL,
    "editId" TEXT NOT NULL,
    "stage" TEXT NOT NULL,
    "taskId" TEXT NOT NULL DEFAULT '',
    "request" JSONB NOT NULL,
    "answer" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiVideoEditStage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AiVideoEditStage_editId_stage_taskId_key" ON "AiVideoEditStage"("editId", "stage", "taskId");

-- AddForeignKey
ALTER TABLE "AiVideoEditStage" ADD CONSTRAINT "AiVideoEditStage_editId_fkey" FOREIGN KEY ("editId") REFERENCES "AiVideoEdit"("id") ON DELETE CASCADE ON UPDATE CASCADE;
