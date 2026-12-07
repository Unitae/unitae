-- Territory had no index led by congregationId: its only tenant-keyed index was the unique (id, congregationId).
-- A count scoped by congregationId read the whole table through the covering index (1.42 ms on 100k synthetic rows,
-- one tenant in a thousand); with this index the planner bitmap-scans the tenant's rows (0.26 ms, same rows).
CREATE INDEX "Territory_congregationId_idx" ON "Territory"("congregationId");
