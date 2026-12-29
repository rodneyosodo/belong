-- Undoable deletes: rows are hidden, then purged after 30 days.
alter table "persons" add column if not exists "deleted_at" timestamptz;
alter table "persons" add column if not exists "import_id" uuid;
alter table "relationships" add column if not exists "deleted_at" timestamptz;
alter table "relationships" add column if not exists "import_id" uuid;

create table if not exists "imports" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "filled" jsonb not null default '[]',
  "created_at" timestamptz not null default current_timestamp
);

create table if not exists "memories" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "type" text not null default 'custom',
  "title" text not null,
  "date" text not null default '',
  "body" text not null default '',
  "pinned" boolean not null default false,
  "created_by" text references "user"("id") on delete set null,
  "created_at" timestamptz not null default current_timestamp,
  "updated_at" timestamptz not null default current_timestamp
);
create index if not exists "memories_organization_id_idx" on "memories" ("organization_id");

create table if not exists "memory_people" (
  "memory_id" uuid not null references "memories"("id") on delete cascade,
  "person_id" uuid not null references "persons"("id") on delete cascade,
  primary key ("memory_id", "person_id")
);
create index if not exists "memory_people_person_id_idx" on "memory_people" ("person_id");

-- Per-person events become memories (same ids). "person_events" is left in place, unused.
insert into "memories" ("id", "organization_id", "type", "title", "date", "body", "created_at", "updated_at")
  select "id", "organization_id", "type", "title", "date", "description", "created_at", "updated_at"
  from "person_events" on conflict do nothing;
insert into "memory_people" ("memory_id", "person_id")
  select "id", "person_id" from "person_events" on conflict do nothing;

create table if not exists "places" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "name" text not null,
  "address" text not null default '',
  "notes" text not null default '',
  "created_at" timestamptz not null default current_timestamp
);
create index if not exists "places_organization_id_idx" on "places" ("organization_id");

create table if not exists "residences" (
  "id" uuid primary key default gen_random_uuid(),
  "place_id" uuid not null references "places"("id") on delete cascade,
  "person_id" uuid not null references "persons"("id") on delete cascade,
  "from_date" text not null default '',
  "to_date" text not null default ''
);
create index if not exists "residences_place_id_idx" on "residences" ("place_id");
create index if not exists "residences_person_id_idx" on "residences" ("person_id");

create table if not exists "media" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "person_id" uuid references "persons"("id") on delete cascade,
  "memory_id" uuid references "memories"("id") on delete cascade,
  "name" text not null default '',
  "mime" text not null,
  "size" integer not null,
  "data" bytea not null,
  "created_at" timestamptz not null default current_timestamp
);
create index if not exists "media_organization_id_idx" on "media" ("organization_id");

create table if not exists "messages" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "user_id" text not null references "user"("id") on delete cascade,
  "body" text not null,
  "reactions" jsonb not null default '{}',
  "created_at" timestamptz not null default current_timestamp
);
create index if not exists "messages_organization_id_idx" on "messages" ("organization_id", "created_at");

create table if not exists "invite_links" (
  "token" text primary key,
  "organization_id" text not null references "organization"("id") on delete cascade,
  "role" text not null check ("role" in ('admin', 'member')),
  "expires_at" timestamptz not null,
  "created_at" timestamptz not null default current_timestamp
);
create index if not exists "invite_links_organization_id_idx" on "invite_links" ("organization_id");
