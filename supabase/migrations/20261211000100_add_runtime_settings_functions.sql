-- Applied to project huohlaqhqsiamzcsglrg (2026-12-11). Documentation of what is already live.
-- Runtime configuration lives in Supabase: plain values in public.system_settings
-- (key 'config.<NAME>', value {"value": "..."}), secrets in Vault
-- (value {"secret_reference": "vault:<uuid>"}). Server-only (service_role).

create or replace function public.backend_get_runtime_settings(
  p_keys text[],
  p_organization_id uuid default null
)
returns table(key text, value text, is_secret boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_org uuid := coalesce(p_organization_id, (select o.id from public.organizations o order by o.created_at limit 1));
begin
  return query
  select substr(s.key, 8),
         case when s.value ? 'secret_reference'
              then private.decrypt_secret_reference(s.value ->> 'secret_reference')
              else s.value ->> 'value' end,
         (s.value ? 'secret_reference')
  from public.system_settings s
  where s.organization_id = v_org
    and s.key like 'config.%'
    and substr(s.key, 8) = any (p_keys);
end;
$$;

create or replace function public.backend_set_runtime_setting(
  p_key text,
  p_value text,
  p_is_secret boolean default false,
  p_description text default null,
  p_organization_id uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := coalesce(p_organization_id, (select o.id from public.organizations o order by o.created_at limit 1));
  v_existing jsonb;
  v_ref text;
  v_vault uuid;
  v_new jsonb;
begin
  if p_key is null or p_key !~ '^[A-Z][A-Z0-9_]{2,63}$' then
    raise exception 'invalid setting key';
  end if;
  if p_value is null or length(p_value) = 0 then
    raise exception 'value is required';
  end if;

  select s.value into v_existing
  from public.system_settings s
  where s.organization_id = v_org and s.key = 'config.' || p_key;

  if p_is_secret then
    if v_existing ? 'secret_reference' then
      v_ref := v_existing ->> 'secret_reference';
      execute 'select vault.update_secret($1,$2)' using replace(v_ref, 'vault:', '')::uuid, p_value;
    else
      execute 'select vault.create_secret($1,$2,$3)' into v_vault
        using p_value,
              'azwa_cfg_' || lower(p_key) || '_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
              'AzWA runtime setting ' || p_key;
      v_ref := 'vault:' || v_vault::text;
    end if;
    v_new := jsonb_build_object('secret_reference', v_ref);
  else
    v_new := jsonb_build_object('value', p_value);
  end if;

  insert into public.system_settings(organization_id, key, value, description)
  values (v_org, 'config.' || p_key, v_new, p_description)
  on conflict (organization_id, key) do update
    set value = excluded.value,
        description = coalesce(excluded.description, public.system_settings.description),
        updated_at = now();
end;
$$;

-- Names and metadata only (never values): safe for status screens and deploy checks.
create or replace function public.backend_runtime_setting_status(p_organization_id uuid default null)
returns table(key text, is_secret boolean, updated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select substr(s.key, 8), (s.value ? 'secret_reference'), s.updated_at
  from public.system_settings s
  where s.organization_id = coalesce(p_organization_id, (select o.id from public.organizations o order by o.created_at limit 1))
    and s.key like 'config.%'
  order by 1;
$$;

revoke all on function public.backend_get_runtime_settings(text[], uuid) from public, anon, authenticated;
revoke all on function public.backend_set_runtime_setting(text, text, boolean, text, uuid) from public, anon, authenticated;
revoke all on function public.backend_runtime_setting_status(uuid) from public, anon, authenticated;
grant execute on function public.backend_get_runtime_settings(text[], uuid) to service_role;
grant execute on function public.backend_set_runtime_setting(text, text, boolean, text, uuid) to service_role;
grant execute on function public.backend_runtime_setting_status(uuid) to service_role;
