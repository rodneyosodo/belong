-- What changed on a person, by whom. Purged together with the person.
create table if not exists "person_history" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "person_id" uuid not null references "persons"("id") on delete cascade,
  "created_by" text references "user"("id") on delete set null,
  "action" text not null,
  "changes" jsonb not null default '{}',
  -- The import or merge this belongs to, if any.
  "ref" uuid,
  "created_at" timestamptz not null default clock_timestamp()
);
create index if not exists "person_history_person_id_idx" on "person_history" ("person_id", "created_at");
create index if not exists "person_history_organization_id_idx" on "person_history" ("organization_id", "created_at");

-- "undo" lists exactly what the merge moved, so it can be moved back.
create table if not exists "person_merges" (
  "id" uuid primary key default gen_random_uuid(),
  "organization_id" text not null references "organization"("id") on delete cascade,
  "kept_id" uuid not null references "persons"("id") on delete cascade,
  "removed_id" uuid not null references "persons"("id") on delete cascade,
  "created_by" text references "user"("id") on delete set null,
  "undo" jsonb not null,
  "undone_at" timestamptz,
  "created_at" timestamptz not null default current_timestamp
);
create index if not exists "person_merges_kept_id_idx" on "person_merges" ("kept_id");
create index if not exists "person_merges_removed_id_idx" on "person_merges" ("removed_id");

-- Pairs someone has confirmed are two different people.
create table if not exists "distinct_people" (
  "organization_id" text not null references "organization"("id") on delete cascade,
  "person_a_id" uuid not null references "persons"("id") on delete cascade,
  "person_b_id" uuid not null references "persons"("id") on delete cascade,
  primary key ("person_a_id", "person_b_id"),
  check ("person_a_id" < "person_b_id")
);
create index if not exists "distinct_people_organization_id_idx" on "distinct_people" ("organization_id");
