-- Per-tree custom fields let each family name the details that matter to it
-- (a house, a naming tradition, a community, a title) without hardcoding them in the app.
create table if not exists "tree_fields" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "key" text not null,
  "label" text not null,
  "hint" text not null default '',
  "position" integer not null default 0,
  "created_at" timestamptz not null default current_timestamp,
  unique ("organization_id", "key")
);
create index if not exists "tree_fields_organization_id_idx" on "tree_fields" ("organization_id");

-- Sources a family can cite for a person's details and stories.
create table if not exists "sources" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "person_id" uuid not null references "persons"("id") on delete cascade,
  "title" text not null,
  "url" text not null default '',
  "note" text not null default '',
  "import_id" uuid,
  "created_by" text references "user"("id") on delete set null,
  "created_at" timestamptz not null default current_timestamp
);
create index if not exists "sources_organization_id_idx" on "sources" ("organization_id");
create index if not exists "sources_person_id_idx" on "sources" ("person_id");
