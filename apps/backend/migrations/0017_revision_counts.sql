-- Store snapshot summary counts on the revision row so listing many versions does not
-- need to detoast and read every full snapshot just to show its totals.
alter table "tree_revisions" add column if not exists "person_count" integer not null default 0;
alter table "tree_revisions" add column if not exists "relationship_count" integer not null default 0;
alter table "tree_revisions" add column if not exists "memory_count" integer not null default 0;
alter table "tree_revisions" add column if not exists "media_count" integer not null default 0;

-- Count visible content using the same filters as the read paths; snapshots still keep
-- soft-deleted rows for restoration.
update "tree_revisions" r
set "person_count" = (
      select count(*)::int from jsonb_array_elements(r."snapshot"->'persons') p
      where (p->>'deleted_at') is null
    ),
    "relationship_count" = (
      select count(*)::int from jsonb_array_elements(r."snapshot"->'relationships') rel
      where (rel->>'deleted_at') is null
        and exists (
          select 1 from jsonb_array_elements(r."snapshot"->'persons') p
          where p->>'id' = rel->>'person_a_id' and (p->>'deleted_at') is null
        )
        and exists (
          select 1 from jsonb_array_elements(r."snapshot"->'persons') p
          where p->>'id' = rel->>'person_b_id' and (p->>'deleted_at') is null
        )
    ),
    "memory_count" = coalesce(jsonb_array_length(r."snapshot"->'memories'), 0),
    "media_count" = (
      select count(*)::int from jsonb_array_elements(r."snapshot"->'media') m
      where (m->>'deleted_at') is null
    );
