-- Long-lived, revocable API keys for MCP clients (better-auth api-key plugin).
-- Only the SHA-256 hash of the key is stored; the full key is shown once on creation.
create table if not exists "apikey" (
  "id" text not null primary key,
  "configId" text not null default 'default',
  "name" text,
  "start" text,
  "referenceId" text not null references "user"("id") on delete cascade,
  "prefix" text,
  "key" text not null,
  "refillInterval" integer,
  "refillAmount" integer,
  "lastRefillAt" timestamptz,
  "enabled" boolean default true,
  "rateLimitEnabled" boolean default true,
  "rateLimitTimeWindow" integer,
  "rateLimitMax" integer,
  "requestCount" integer default 0,
  "remaining" integer,
  "lastRequest" timestamptz,
  "expiresAt" timestamptz,
  "createdAt" timestamptz not null default current_timestamp,
  "updatedAt" timestamptz not null default current_timestamp,
  "permissions" text,
  "metadata" text
);
create index if not exists "apikey_key_idx" on "apikey" ("key");
create index if not exists "apikey_reference_id_idx" on "apikey" ("referenceId");
create index if not exists "apikey_config_id_idx" on "apikey" ("configId");
