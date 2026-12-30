-- A combined tree is a live, read-only view over two or more separate trees.
-- People are matched across the sources, and nothing is copied: edits still happen in the
-- source trees, so the combined view always shows their latest state.
create table if not exists "combined_trees" (
  "organization_id" text primary key references "organization"("id") on delete cascade,
  "created_at" timestamptz not null default current_timestamp
);

create table if not exists "combined_tree_sources" (
  "organization_id" text not null references "combined_trees"("organization_id") on delete cascade,
  "source_tree_id" text not null references "organization"("id") on delete cascade,
  "position" integer not null default 0,
  "created_at" timestamptz not null default current_timestamp,
  primary key ("organization_id", "source_tree_id"),
  check ("organization_id" <> "source_tree_id")
);
create index if not exists "combined_tree_sources_source_idx"
  on "combined_tree_sources" ("source_tree_id");

-- Manual corrections to automatic matching: "same" links two people, "different" keeps
-- two same-named people apart. Rows are ordered with person_a_id < person_b_id.
create table if not exists "combined_person_matches" (
  "organization_id" text not null references "combined_trees"("organization_id") on delete cascade,
  "person_a_id" uuid not null references "persons"("id") on delete cascade,
  "person_b_id" uuid not null references "persons"("id") on delete cascade,
  "relation" text not null check ("relation" in ('same', 'different')),
  "created_by" text references "user"("id") on delete set null,
  "created_at" timestamptz not null default current_timestamp,
  primary key ("organization_id", "person_a_id", "person_b_id"),
  check ("person_a_id" < "person_b_id")
);
create index if not exists "combined_person_matches_org_idx"
  on "combined_person_matches" ("organization_id");
