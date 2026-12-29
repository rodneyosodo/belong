-- Who added what, for the family updates feed. Older rows have no known author.
alter table "persons" add column if not exists "created_by" text references "user"("id") on delete set null;
alter table "places" add column if not exists "created_by" text references "user"("id") on delete set null;
alter table "media" add column if not exists "created_by" text references "user"("id") on delete set null;
