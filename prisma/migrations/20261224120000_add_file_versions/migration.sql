-- AlterTable
ALTER TABLE "fs_nodes" ADD COLUMN     "contentAt" TIMESTAMP(3),
ADD COLUMN     "contentById" TEXT;

-- CreateTable
CREATE TABLE "file_versions" (
    "id" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "authorId" TEXT,
    "savedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "file_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "file_versions_nodeId_savedAt_idx" ON "file_versions"("nodeId", "savedAt");

-- AddForeignKey
ALTER TABLE "file_versions" ADD CONSTRAINT "file_versions_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "fs_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
