-- These extensions are relocatable. Moving pgcrypto is safe after ensuring
-- every function that uses its hash helpers resolves them through extensions.
create schema if not exists extensions;
alter extension btree_gist set schema extensions;
alter extension pgcrypto set schema extensions;

-- This helper is immutable and called from a trusted definer function. Keep
-- its lookup independent from caller-controlled search_path values.
create or replace function public.trial_identity_hash(p_value text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select pg_catalog.encode(
    extensions.digest(
      pg_catalog.lower(pg_catalog.regexp_replace(pg_catalog.btrim(p_value), '[^[:alnum:]@.]', '', 'g')),
      'sha256'
    ),
    'hex'
  )
$$;

-- Put protected schemas ahead of extension schemas and keep the temporary
-- schema last for every definer RPC to prevent object shadowing.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as signature
    from pg_catalog.pg_proc as p
    join pg_catalog.pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.proname <> 'public_tenant_config'
  loop
    execute pg_catalog.format(
      'alter function %s set search_path = pg_catalog, public, extensions, auth, pg_temp',
      f.signature
    );
  end loop;
end;
$$;
