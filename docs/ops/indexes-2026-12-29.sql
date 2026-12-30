-- Concurrent Postgres indexes matching prisma/schema.prisma (2026-12-29).
-- Run manually against production Postgres OUTSIDE a transaction block (psql -f docs/ops/indexes-2026-12-29.sql).
-- All CREATE INDEX CONCURRENTLY statements are safe to run while web, engine, and kly are live.

-- Missing foreign-key indexes
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdRun_userId_idx" ON "AdRun" ("userId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AbuseFlag_workspaceId_idx" ON "AbuseFlag" ("workspaceId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ContentItem_planId_idx" ON "ContentItem" ("planId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ReferenceInspection_workspaceId_idx" ON "ReferenceInspection" ("workspaceId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "ReferenceSelection_referenceId_idx" ON "ReferenceSelection" ("referenceId");

-- Hot-query & pruning indexes
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OAuthToken_expiresAt_idx" ON "OAuthToken" ("expiresAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdsTrialClaim_workspaceId_idx" ON "AdsTrialClaim" ("workspaceId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdsTrialClaim_ipHash_createdAt_idx" ON "AdsTrialClaim" ("ipHash", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdsEvent_name_runId_idx" ON "AdsEvent" ("name", "runId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "EmailVerificationToken_expiresAt_idx" ON "EmailVerificationToken" ("expiresAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdsRateLimit_createdAt_idx" ON "AdsRateLimit" ("createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OutboundLead_voicePushedAt_idx" ON "OutboundLead" ("voicePushedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OutboundLead_emailCheck_status_idx" ON "OutboundLead" ("emailCheck", "status");

-- Optional cleanup AFTER the replacement indexes above finish building and are verified:
-- DROP INDEX CONCURRENTLY IF EXISTS "GeneratedVideo_userId_idx";
-- DROP INDEX CONCURRENTLY IF EXISTS "ActorPreset_userId_idx";
-- DROP INDEX CONCURRENTLY IF EXISTS "Webhook_userId_idx";
-- DROP INDEX CONCURRENTLY IF EXISTS "FalCompositeVideo_userId_idx";
-- DROP INDEX CONCURRENTLY IF EXISTS "AdsTrialClaim_ipHash_idx";
