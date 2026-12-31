-- Ensure media always has bytes either inline or in object storage, even for
-- databases that applied 0014 before this constraint was added.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'media_data_or_storage_key_check') then
    alter table "media" add constraint "media_data_or_storage_key_check"
      check ("data" is not null or "storage_key" is not null);
  end if;
end $$;

-- Tie stored images to their owning user or tree. Cleanup checks this association,
-- so a cover or avatar URL can never delete another resource's image.
alter table "images" add column if not exists "owner_type" text;
alter table "images" add column if not exists "owner_id" text;
create index if not exists "images_owner_idx" on "images" ("owner_type", "owner_id");

update "images" i
set "owner_type" = 'user', "owner_id" = u.id
from "user" u
where i."owner_type" is null and u.image = '/api/images/' || i.id::text;

update "images" i
set "owner_type" = 'tree', "owner_id" = o.id
from organization o
where i."owner_type" is null and o."coverImage" = '/api/images/' || i.id::text;

-- Failed object deletions are persisted and retried later instead of leaking
-- orphaned objects when storage is temporarily unavailable.
create table if not exists "object_deletions" (
  "storage_key" text primary key,
  "created_at" timestamptz not null default current_timestamp,
  "attempts" integer not null default 0,
  "last_error" text not null default ''
);
