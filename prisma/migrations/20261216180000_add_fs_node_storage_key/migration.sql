-- Uploaded (binary) files keep their bytes in Supabase Storage; this is the object key
ALTER TABLE "fs_nodes" ADD COLUMN "storageKey" TEXT;
