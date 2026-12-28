-- Concurrent Postgres indexes matching prisma/schema.prisma (PR F, 2026-12-28).
-- Run manually against production Postgres OUTSIDE a transaction block (psql -f docs/ops/indexes-2026-12-28.sql).
-- All CREATE INDEX CONCURRENTLY statements are safe to run while web, engine, and kly are live.

CREATE INDEX CONCURRENTLY IF NOT EXISTS "BrandProfile_domain_idx" ON "BrandProfile" ("domain");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdRun_brandProfileId_createdAt_idx" ON "AdRun" ("brandProfileId", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Ad_runId_status_idx" ON "Ad" ("runId", "status");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "Ad_workspaceId_status_updatedAt_idx" ON "Ad" ("workspaceId", "status", "updatedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdJob_runId_status_type_idx" ON "AdJob" ("runId", "status", "type");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdJob_adId_idx" ON "AdJob" ("adId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CreditLedger_reason_expiresAt_idx" ON "CreditLedger" ("reason", "expiresAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "CreditLedger_runId_reason_idx" ON "CreditLedger" ("runId", "reason");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdsEvent_workspaceId_name_createdAt_idx" ON "AdsEvent" ("workspaceId", "name", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdsEvent_userId_name_createdAt_idx" ON "AdsEvent" ("userId", "name", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MetaPublish_status_metaAdId_idx" ON "MetaPublish" ("status", "metaAdId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MetaPublish_metaAdId_idx" ON "MetaPublish" ("metaAdId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "AdsGift_claimedWorkspaceId_idx" ON "AdsGift" ("claimedWorkspaceId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StudioSession_status_lastActivityAt_idx" ON "StudioSession" ("status", "lastActivityAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StudioMessage_status_role_createdAt_idx" ON "StudioMessage" ("status", "role", "createdAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StudioEvent_messageId_type_idx" ON "StudioEvent" ("messageId", "type");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "StudioRender_messageId_idx" ON "StudioRender" ("messageId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OutboundLead_email_idx" ON "OutboundLead" ("email");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OutboundLead_voiceStatus_idx" ON "OutboundLead" ("voiceStatus");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "OutboundSend_dryRun_kind_sentAt_idx" ON "OutboundSend" ("dryRun", "kind", "sentAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "GrowthOpportunity_source_sourceObjectId_idx" ON "GrowthOpportunity" ("source", "sourceObjectId");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "GrowthOpportunity_source_occurredAt_idx" ON "GrowthOpportunity" ("source", "occurredAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MetaLead_receivedAt_idx" ON "MetaLead" ("receivedAt");
CREATE INDEX CONCURRENTLY IF NOT EXISTS "MetaLead_deletedAt_idx" ON "MetaLead" ("deletedAt");

-- Optional cleanup AFTER the composite replacements above finish building and are verified:
-- DROP INDEX CONCURRENTLY IF EXISTS "Ad_runId_idx";
-- DROP INDEX CONCURRENTLY IF EXISTS "AdJob_runId_idx";
-- DROP INDEX CONCURRENTLY IF EXISTS "AdsEvent_workspaceId_idx";
