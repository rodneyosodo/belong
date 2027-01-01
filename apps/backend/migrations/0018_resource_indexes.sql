-- Cover the hot list and freshness queries so tree opening stays fast and index scans stay
-- small on low-memory servers. Composite indexes also serve lookups by organization_id.
create index if not exists "memories_organization_created_idx"
  on "memories" ("organization_id", "created_at");

create index if not exists "memories_organization_updated_idx"
  on "memories" ("organization_id", "updated_at");

create index if not exists "places_organization_created_idx"
  on "places" ("organization_id", "created_at");

create index if not exists "media_organization_created_idx"
  on "media" ("organization_id", "created_at")
  where "deleted_at" is null;

create index if not exists "tree_fields_organization_position_idx"
  on "tree_fields" ("organization_id", "position", "created_at", "id");

create index if not exists "sources_organization_created_idx"
  on "sources" ("organization_id", "created_at", "id");

create index if not exists "persons_organization_updated_idx"
  on "persons" ("organization_id", "updated_at");

-- Purge old deleted media without scanning the whole table.
create index if not exists "media_deleted_at_idx"
  on "media" ("deleted_at")
  where "deleted_at" is not null;
