-- The notifications behind the bell: one row per recipient for each notice, or batch told together, that left the
-- pipeline. Expand only: one new table, nothing read or written by the previous image. Idempotent.

CREATE TABLE IF NOT EXISTS "InboxNotification" (
    "id" SERIAL NOT NULL,
    "congregationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "payloads" JSONB NOT NULL,
    "source" TEXT NOT NULL,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxNotification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "InboxNotification_userId_source_key" ON "InboxNotification"("userId", "source");
CREATE UNIQUE INDEX IF NOT EXISTS "InboxNotification_id_congregationId_key" ON "InboxNotification"("id", "congregationId");
CREATE INDEX IF NOT EXISTS "InboxNotification_userId_congregationId_createdAt_idx" ON "InboxNotification"("userId", "congregationId", "createdAt");
CREATE INDEX IF NOT EXISTS "InboxNotification_createdAt_idx" ON "InboxNotification"("createdAt");

ALTER TABLE "InboxNotification" DROP CONSTRAINT IF EXISTS "InboxNotification_congregationId_fkey";
ALTER TABLE "InboxNotification" ADD CONSTRAINT "InboxNotification_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "InboxNotification" DROP CONSTRAINT IF EXISTS "InboxNotification_userId_fkey";
ALTER TABLE "InboxNotification" ADD CONSTRAINT "InboxNotification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InboxNotification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "InboxNotification" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "InboxNotification";
CREATE POLICY tenant_isolation ON "InboxNotification" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );
