-- Read-only checks. Run after the v4 migration if needed.
select 'horses' as table_name,count(*) as retained_rows from public.horses
union all select 'races',count(*) from public.races
union all select 'race_entries',count(*) from public.race_entries
union all select 'predictions',count(*) from public.predictions
union all select 'tickets',count(*) from public.tickets
union all select 'ticket_combinations',count(*) from public.ticket_combinations
union all select 'ticket_horses',count(*) from public.ticket_horses
union all select 'imports',count(*) from public.imports;
select proname,pg_get_function_identity_arguments(oid) as arguments,prosecdef as security_definer
from pg_proc where pronamespace='public'::regnamespace
and (proname='add_keiba_ticket' or proname like '%keiba%v2' or proname like '%keiba%v4' or proname like '%keiba%v5') order by proname;
select tablename,rowsecurity from pg_tables where schemaname='public'
and tablename in ('app_owner','horses','races','race_entries','predictions','tickets','ticket_combinations','ticket_horses','imports');
