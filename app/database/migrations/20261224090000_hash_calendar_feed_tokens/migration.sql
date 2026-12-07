-- Calendar feed tokens are stored as their SHA-256 (hex), as password-reset tokens are: a database read or a backup
-- taken after this migration no longer yields working feed addresses. Backups taken before it still hold the raw
-- tokens. Nothing changes for a person's link: its raw token hashes to the stored value, so a subscribed calendar keeps
-- working. A raw token is the 43-character base64url form of 32 random bytes; a stored hash is 64 hex characters. Only
-- the raw form is rewritten, so a second run changes nothing. No congregation column, so no row-level security applies.

UPDATE "CalendarFeedToken"
SET "token" = encode(sha256(convert_to("token", 'UTF8')), 'hex')
WHERE length("token") = 43;
