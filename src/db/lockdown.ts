/**
 * Supabase puts a web API in front of the "public" tables, for apps that talk to it straight from the browser.
 * This app never does. So its API roles lose every right, now and for tables added later, and row security shuts whatever is left.
 * The app itself owns the tables, which row security doesn't affect. On other databases these roles don't exist and nothing changes.
 */
export const LOCKDOWN = `
do $$
declare
  who text;
  t record;
begin
  if not exists (select from pg_roles where rolname = 'anon') then return; end if;
  for who in select rolname from pg_roles where rolname in ('anon', 'authenticated', 'service_role') loop
    execute format('revoke all on all tables in schema public from %I', who);
    execute format('revoke all on all sequences in schema public from %I', who);
    execute format('revoke all on all functions in schema public from %I', who);
    execute format('revoke all on schema public from %I', who);
    execute format('alter default privileges in schema public revoke all on tables from %I', who);
    execute format('alter default privileges in schema public revoke all on sequences from %I', who);
    execute format('alter default privileges in schema public revoke all on functions from %I', who);
  end loop;
  revoke all on schema public from public;
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') loop
    execute format('alter table public.%I enable row level security', t.relname);
  end loop;
end $$`;

/** Every right the API roles still have on a table. Must be empty. */
export const LEFT_OPEN = `
select r.rolname as who, c.relname as "table" from pg_roles r, pg_class c
where r.rolname in ('anon', 'authenticated', 'service_role') and c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
  and (has_table_privilege(r.oid, c.oid, 'select, insert, update, delete') or not c.relrowsecurity)`;
