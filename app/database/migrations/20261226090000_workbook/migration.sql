-- The midweek meeting workbook, kept per congregation for its weeks (only the read content, never the PDF), so the
-- other meetings of those weeks can be filled without uploading it again. One row per issue: dropping the same issue
-- again replaces its row. Expand only: one new table, nothing read or written by the previous image. Idempotent.

CREATE TABLE IF NOT EXISTS "Workbook" (
    "id" SERIAL NOT NULL,
    "congregationId" INTEGER NOT NULL,
    "issue" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "weeks" JSONB NOT NULL,
    "uploadedById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Workbook_pkey" PRIMARY KEY ("id")
);

-- One row per issue and congregation; its leading congregationId serves the tenant's reads, so no index of its own.
CREATE UNIQUE INDEX IF NOT EXISTS "Workbook_congregationId_issue_key" ON "Workbook"("congregationId", "issue");
CREATE UNIQUE INDEX IF NOT EXISTS "Workbook_id_congregationId_key" ON "Workbook"("id", "congregationId");

ALTER TABLE "Workbook" DROP CONSTRAINT IF EXISTS "Workbook_congregationId_fkey";
ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_congregationId_fkey" FOREIGN KEY ("congregationId") REFERENCES "Congregation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Workbook" DROP CONSTRAINT IF EXISTS "Workbook_uploadedById_fkey";
ALTER TABLE "Workbook" ADD CONSTRAINT "Workbook_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Workbook" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Workbook" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "Workbook";
CREATE POLICY tenant_isolation ON "Workbook" FOR ALL
  USING (
    CASE
      WHEN NULLIF(current_setting('app.congregation_id', true), '') IS NULL THEN true
      ELSE "congregationId" = current_setting('app.congregation_id', true)::int
    END
  );
