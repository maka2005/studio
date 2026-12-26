-- Apply the service form limits to every path that writes services, including
-- organization creation. Preserve the ability to archive an existing long service.
create or replace function public.validate_service_form_values()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
declare legacy_archive boolean := false;
begin
  if tg_op = 'UPDATE' then
    legacy_archive := old.duration_minutes > 1440
      and new.duration_minutes = old.duration_minutes and not new.active;
  end if;
  if new.name is null or char_length(btrim(new.name)) not between 1 and 120
     or new.category is null or char_length(btrim(new.category)) not between 1 and 60
     or new.price_cents is null or new.price_cents < 0
     or new.duration_minutes is null or new.duration_minutes < 1
     or (new.duration_minutes > 1440 and not legacy_archive) then
    raise exception 'bad_service';
  end if;
  new.name := btrim(new.name);
  new.category := btrim(new.category);
  return new;
end;
$$;

drop trigger if exists services_validate_form_values on public.services;
create trigger services_validate_form_values
before insert or update of name, category, price_cents, duration_minutes, active
on public.services for each row execute function public.validate_service_form_values();
