-- AlterTable
ALTER TABLE "users" ADD COLUMN     "guestUntil" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "users_guestUntil_idx" ON "users"("guestUntil");
