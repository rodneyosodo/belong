-- Indexes for the hottest lookups: tree access, person lists, relationship checks and history.
create index if not exists "member_organizationId_userId_idx"
  on "member" ("organizationId", "userId");

create index if not exists "persons_organization_id_created_at_idx"
  on "persons" ("organization_id", "created_at", "id")
  where "deleted_at" is null;

create index if not exists "relationships_organization_id_created_at_idx"
  on "relationships" ("organization_id", "created_at", "id")
  where "deleted_at" is null;

create index if not exists "relationships_org_person_b_type_idx"
  on "relationships" ("organization_id", "person_b_id", "type")
  where "deleted_at" is null;

create index if not exists "relationships_org_person_a_type_idx"
  on "relationships" ("organization_id", "person_a_id", "type")
  where "deleted_at" is null;
