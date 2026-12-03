-- CreateTable
CREATE TABLE "AiEditPictureCache" (
    "key" TEXT NOT NULL,
    "asset" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiEditPictureCache_pkey" PRIMARY KEY ("key")
);
