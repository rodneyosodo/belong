-- Store snapshot summary counts on the revision row so listing many versions does not
-- need to detoast and read every full snapshot just to show its totals.
alter table "tree_revisions" add column if not exists "person_count" integer not null default 0;
alter table "tree_revisions" add column if not exists "relationship_count" integer not null default 0;
alter table "tree_revisions" add column if not exists "memory_count" integer not null default 0;
alter table "tree_revisions" add column if not exists "media_count" integer not null default 0;

update "tree_revisions"
set "person_count" = coalesce(jsonb_array_length("snapshot"->'persons'), 0),
    "relationship_count" = coalesce(jsonb_array_length("snapshot"->'relationships'), 0),
    "memory_count" = coalesce(jsonb_array_length("snapshot"->'memories'), 0),
    "media_count" = coalesce(jsonb_array_length("snapshot"->'media'), 0);
