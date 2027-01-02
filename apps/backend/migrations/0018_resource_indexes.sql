-- migrate:no-transaction
-- Cover the hot list, freshness and expiry queries so tree opening and cleanup stay fast
-- and index scans stay small on low-memory servers. CONCURRENTLY avoids blocking writes
-- while the indexes build; each statement runs outside a transaction in the migration runner.
create index concurrently if not exists "memories_organization_created_idx"
  on "memories" ("organization_id", "created_at");

create index concurrently if not exists "memories_organization_updated_idx"
  on "memories" ("organization_id", "updated_at");

create index concurrently if not exists "places_organization_created_idx"
  on "places" ("organization_id", "created_at");

create index concurrently if not exists "media_organization_created_idx"
  on "media" ("organization_id", "created_at")
  where "deleted_at" is null;

create index concurrently if not exists "tree_fields_organization_position_idx"
  on "tree_fields" ("organization_id", "position", "created_at", "id");

create index concurrently if not exists "sources_organization_created_idx"
  on "sources" ("organization_id", "created_at", "id");

create index concurrently if not exists "persons_organization_updated_idx"
  on "persons" ("organization_id", "updated_at");

-- Expiry lookups for the background purge.
create index concurrently if not exists "persons_deleted_at_idx"
  on "persons" ("deleted_at")
  where "deleted_at" is not null;

create index concurrently if not exists "relationships_deleted_at_idx"
  on "relationships" ("deleted_at")
  where "deleted_at" is not null;

create index concurrently if not exists "media_deleted_at_idx"
  on "media" ("deleted_at")
  where "deleted_at" is not null;
