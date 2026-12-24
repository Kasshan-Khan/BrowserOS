-- CreateTable
CREATE TABLE "doc_comments" (
    "id" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "threadId" TEXT,
    "body" TEXT NOT NULL,
    "quote" TEXT,
    "anchor" JSONB,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "doc_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "doc_comments_nodeId_createdAt_idx" ON "doc_comments"("nodeId", "createdAt");

-- CreateIndex
CREATE INDEX "doc_comments_threadId_idx" ON "doc_comments"("threadId");

-- AddForeignKey
ALTER TABLE "doc_comments" ADD CONSTRAINT "doc_comments_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES "fs_nodes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doc_comments" ADD CONSTRAINT "doc_comments_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "doc_comments" ADD CONSTRAINT "doc_comments_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "doc_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

