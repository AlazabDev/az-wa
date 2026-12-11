-- Applied to project huohlaqhqsiamzcsglrg on 2026-12-08 (two migrations, merged here).
-- Additive only. Tables already queried by live code paths:
--   tags, contact_tags, conversation_assignments, outgoing_webhooks,
--   outgoing_webhook_deliveries (automation engine: src/lib/automation/actions.server.ts)
--   template_versions (template create: src/lib/meta/templates.server.ts)
-- All are server-only (RLS on + deny anon/authenticated), same as the rest of the clean backend.

create table if not exists public.tags (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  color text not null default '#6b7280',
  created_at timestamptz not null default now(),
  unique (organization_id, name),
  unique (id, organization_id)
);

create table if not exists public.contact_tags (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references public.contacts(id) on delete cascade,
  tag_id uuid not null references public.tags(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (contact_id, tag_id)
);
create index if not exists contact_tags_tag_id_idx on public.contact_tags(tag_id);

create or replace function private.enforce_contact_tag_same_org()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if (select organization_id from public.contacts where id = new.contact_id)
     is distinct from (select organization_id from public.tags where id = new.tag_id) then
    raise exception 'contact and tag belong to different organizations' using errcode = '23514';
  end if;
  return new;
end; $$;
revoke all on function private.enforce_contact_tag_same_org() from public, anon, authenticated;

drop trigger if exists contact_tags_same_org on public.contact_tags;
create trigger contact_tags_same_org
before insert or update of contact_id, tag_id on public.contact_tags
for each row execute function private.enforce_contact_tag_same_org();

create table if not exists public.conversation_assignments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null,
  assigned_user_id uuid,
  assigned_by uuid references auth.users(id) on delete set null,
  reason text,
  created_at timestamptz not null default now(),
  constraint conversation_assignments_conversation_fk
    foreign key (conversation_id, organization_id)
    references public.conversations(id, organization_id) on delete cascade,
  constraint conversation_assignments_user_fk
    foreign key (organization_id, assigned_user_id)
    references public.organization_members(organization_id, user_id)
    on delete set null (assigned_user_id)
);
create index if not exists conversation_assignments_conv_idx on public.conversation_assignments(conversation_id, created_at desc);
create index if not exists conversation_assignments_org_idx on public.conversation_assignments(organization_id);
create index if not exists conversation_assignments_conversation_fk_idx on public.conversation_assignments(conversation_id, organization_id);
create index if not exists conversation_assignments_user_fk_idx on public.conversation_assignments(organization_id, assigned_user_id);
create index if not exists conversation_assignments_assigned_by_idx on public.conversation_assignments(assigned_by);

create table if not exists public.outgoing_webhooks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null default 'Outgoing webhook',
  target_url text not null check (target_url ~* '^https://'),
  events text[] not null default '{}',
  secret_reference text,
  is_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id)
);
create index if not exists outgoing_webhooks_org_idx on public.outgoing_webhooks(organization_id);
drop trigger if exists outgoing_webhooks_set_updated_at on public.outgoing_webhooks;
create trigger outgoing_webhooks_set_updated_at before update on public.outgoing_webhooks
for each row execute function private.set_updated_at();

create table if not exists public.outgoing_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  outgoing_webhook_id uuid not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','sending','delivered','failed')),
  attempt int not null default 1,
  http_status int,
  response_excerpt text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  constraint outgoing_webhook_deliveries_webhook_fk
    foreign key (outgoing_webhook_id, organization_id)
    references public.outgoing_webhooks(id, organization_id) on delete cascade
);
create index if not exists outgoing_webhook_deliveries_webhook_idx on public.outgoing_webhook_deliveries(outgoing_webhook_id, created_at desc);
create index if not exists outgoing_webhook_deliveries_org_idx on public.outgoing_webhook_deliveries(organization_id);
create index if not exists outgoing_webhook_deliveries_webhook_fk_idx on public.outgoing_webhook_deliveries(outgoing_webhook_id, organization_id);

create table if not exists public.template_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  template_id uuid not null,
  version_no int not null default 1,
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint template_versions_template_fk
    foreign key (template_id, organization_id)
    references public.templates(id, organization_id) on delete cascade,
  unique (template_id, version_no)
);
create index if not exists template_versions_org_idx on public.template_versions(organization_id);
create index if not exists template_versions_template_fk_idx on public.template_versions(template_id, organization_id);

do $$
declare t text;
begin
  foreach t in array array['tags','contact_tags','conversation_assignments','outgoing_webhooks','outgoing_webhook_deliveries','template_versions']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists no_direct_client_access on public.%I', t);
    execute format('create policy no_direct_client_access on public.%I for all to anon, authenticated using (false) with check (false)', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;

drop policy if exists no_direct_client_access on public.message_templates;
create policy no_direct_client_access on public.message_templates for all to anon, authenticated using (false) with check (false);
