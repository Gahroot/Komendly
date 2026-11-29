-- RF-001: extend unpaid free-pack (trial) ad files from the old 7-day TTL to 35 days after they were made.
-- Matches the engine's new ASSET_TTL_DAYS default (engine/src/config.ts) and the cleanup rule (engine/src/jobs/cleanup.ts):
-- a workspace with a paid CreditLedger row (reason topup or subscription_grant) is never swept, so those rows are left alone
-- (cleanup already sets their expiresAt to NULL). Only rows whose expiresAt is still in the future change; files that are
-- already deleted can't be brought back by this.
-- Leaves the blurred "preview" assets (own email-image TTL) alone. Never shortens a TTL (GREATEST).
--
-- Run once against prod, in one transaction:   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f docs/ops/extend-trial-asset-ttl.sql
-- Re-running fails on CREATE TABLE (backup already exists): on purpose, so the first backup is never overwritten.
-- Roll back:  UPDATE "AdAsset" a SET "expiresAt" = b."expiresAt" FROM "AdAsset_backup_ttl_20261129" b WHERE a.id = b.id;

BEGIN;

-- 1) Backup: the exact rows this script changes, as they are now.
CREATE TABLE "AdAsset_backup_ttl_20261129" AS
SELECT x.*
  FROM "AdAsset" x
  JOIN "Ad" a ON a.id = x."adId"
  JOIN "AdRun" r ON r.id = a."runId"
 WHERE r."isTrial"
   AND x.ratio <> 'preview'
   AND x."expiresAt" IS NOT NULL
   AND x."expiresAt" > now()
   AND x."expiresAt" < x."createdAt" + interval '35 days'
   AND NOT EXISTS (SELECT 1 FROM "CreditLedger" l
                    WHERE l."workspaceId" = a."workspaceId" AND l.reason::text IN ('topup', 'subscription_grant'));

SELECT count(*) AS rows_to_extend FROM "AdAsset_backup_ttl_20261129";

-- 2) Extend: expiresAt = createdAt + 35 days for exactly the backed-up rows.
UPDATE "AdAsset" x
   SET "expiresAt" = GREATEST(x."expiresAt", x."createdAt" + interval '35 days')
  FROM "AdAsset_backup_ttl_20261129" b
 WHERE x.id = b.id;

-- 3) Check: every backed-up row now expires 35 days after it was made.
SELECT count(*) AS still_short
  FROM "AdAsset" x JOIN "AdAsset_backup_ttl_20261129" b ON b.id = x.id
 WHERE x."expiresAt" < x."createdAt" + interval '35 days';

COMMIT;
