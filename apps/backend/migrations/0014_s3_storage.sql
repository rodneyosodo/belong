-- Media bytes can live in S3-compatible object storage (for example HS5) instead of
-- Postgres. Older rows keep their bytes in `data`; new rows store the object key here.
alter table "media" alter column "data" drop not null;
alter table "media" add column if not exists "storage_key" text;
alter table "media" add constraint "media_data_or_storage_key_check"
  check ("data" is not null or "storage_key" is not null);

-- Processed avatar and cover images. Like media, bytes live either in object storage
-- or in Postgres so the app still works without S3 configured.
create table if not exists "images" (
  "id" uuid primary key default gen_random_uuid(),
  "mime" text not null,
  "size" integer not null,
  "data" bytea,
  "storage_key" text,
  "created_at" timestamptz not null default current_timestamp,
  check ("data" is not null or "storage_key" is not null)
);
