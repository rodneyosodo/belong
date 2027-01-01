-- Immutable audit trail for every change made to a tree, including which API key and
-- client (web or MCP) performed it. The organization id is deliberately not a foreign key:
-- an audit trail should survive deleting the tree it describes.
create table if not exists "audit_log" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null,
  "actor_user_id" text references "user"("id") on delete set null,
  "actor_name" text not null default '',
  "actor_email" text not null default '',
  "api_key_id" text,
  "api_key_name" text,
  "api_key_prefix" text,
  "client" text not null default 'web',
  "tool" text,
  "action" text not null,
  "entity_type" text not null default '',
  "entity_id" text,
  "summary" text not null default '',
  "changes" jsonb not null default '{}',
  "metadata" jsonb not null default '{}',
  "created_at" timestamptz not null default clock_timestamp()
);
create index if not exists "audit_log_organization_created_idx"
  on "audit_log" ("organization_id", "created_at" desc);
create index if not exists "audit_log_entity_idx"
  on "audit_log" ("organization_id", "entity_type", "entity_id");
create index if not exists "audit_log_actor_idx"
  on "audit_log" ("actor_user_id", "created_at" desc);
create index if not exists "audit_log_api_key_idx"
  on "audit_log" ("api_key_id", "created_at" desc);

-- Full snapshots of a tree after each content change. Restoring a revision rewinds the
-- tree content, while the audit log and revision list remain intact (like resetting a
-- document to an earlier version, with the reset itself recorded as a new version).
create table if not exists "tree_revisions" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "revision" integer not null,
  "action" text not null default '',
  "summary" text not null default '',
  "audit_id" uuid references "audit_log"("id") on delete set null,
  "created_by" text references "user"("id") on delete set null,
  "api_key_id" text,
  "api_key_name" text,
  "api_key_prefix" text,
  "actor_name" text not null default '',
  "client" text not null default 'web',
  "tool" text,
  "snapshot" jsonb not null,
  "created_at" timestamptz not null default clock_timestamp(),
  unique ("organization_id", "revision")
);
create index if not exists "tree_revisions_organization_created_idx"
  on "tree_revisions" ("organization_id", "created_at" desc);

-- Attribution on per-person history entries, so a person's history can say that an
-- edit came from an API key or an MCP tool.
alter table "person_history" add column if not exists "api_key_id" text;
alter table "person_history" add column if not exists "api_key_name" text;
alter table "person_history" add column if not exists "api_key_prefix" text;
alter table "person_history" add column if not exists "client" text not null default 'web';
alter table "person_history" add column if not exists "tool" text;

-- Media rows are kept as soft-deleted tombstones so that restoring an older tree
-- revision can bring photos and documents back without duplicating their bytes.
alter table "media" add column if not exists "deleted_at" timestamptz;
create index if not exists "media_organization_id_deleted_at_idx"
  on "media" ("organization_id", "deleted_at");

-- Deleting a memory should detach its media (which is soft-deleted) rather than remove
-- the bytes that earlier revisions may need to restore.
alter table "media" drop constraint if exists "media_memory_id_fkey";
alter table "media" add constraint "media_memory_id_fkey"
  foreign key ("memory_id") references "memories"("id") on delete set null;
