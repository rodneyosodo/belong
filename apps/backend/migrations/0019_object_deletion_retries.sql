-- Durable retry schedule for object deletions. Failed attempts back off instead of
-- repeatedly selecting the oldest rows and blocking newer deletions behind them.
alter table "object_deletions"
  add column if not exists "next_attempt_at" timestamptz not null default current_timestamp;

create index if not exists "object_deletions_next_attempt_idx"
  on "object_deletions" ("next_attempt_at", "created_at");
