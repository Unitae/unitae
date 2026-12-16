-- Push notifications: the browsers that receive an account's notices, the instance's Web Push keys, and a push choice
-- beside the e-mail one. Expand only: two new tables and a column with a default, nothing the previous image reads or
-- writes. Idempotent.

ALTER TABLE "NotificationPreference" ADD COLUMN IF NOT EXISTS "push" BOOLEAN NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS "PushDevice" (
    "id" SERIAL NOT NULL,
    "congregationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "endpoint" TEXT NOT NULL,
    "endpointHash" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "browser" TEXT NOT NULL,
    "os" TEXT NOT NULL,
    "vapidKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastPushAt" TIMESTAMP(3),

    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);

-- One row per browser and congregation: each congregation is its own site, so the same browser is two devices there.
CREATE UNIQUE INDEX IF NOT EXISTS "PushDevice_congregationId_endpoint_key" ON "PushDevice"("congregationId", "endpoint");
CREATE UNIQUE INDEX IF NOT EXISTS "PushDevice_congregationId_endpointHash_key" ON "PushDevice"("congregationId", "endpointHash");
CREATE UNIQUE INDEX IF NOT EXISTS "PushDevice_id_congregationId_key" ON "PushDevice"("id", "congregationId");
CREATE INDEX IF NOT EXISTS "PushDevice_userId_congregationId_idx" ON "PushDevice"("userId", "congregationId");

ALTER TABLE "PushDevice" DROP CONSTRAINT IF EXISTS "PushDevice_congregationId_fkey";
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PushDevice" DROP CONSTRAINT IF EXISTS "PushDevice_userId_fkey";
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PushDevice" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PushDevice" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "PushDevice";
CREATE POLICY tenant_isolation ON "PushDevice" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );

-- The instance's keys: no congregation, so no tenant policy (as "Congregation" itself).
CREATE TABLE IF NOT EXISTS "PushKey" (
    "name" TEXT NOT NULL,
    "publicKey" TEXT NOT NULL,
    "privateKey" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushKey_pkey" PRIMARY KEY ("name")
);
