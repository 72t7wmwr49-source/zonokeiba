// Test-only snapshot of the schema confirmed in 開発構成案. NEVER run on production.
export const schema=`
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
grant usage on schema public,auth to authenticated,anon;
grant execute on function auth.uid() to authenticated,anon;
create table public.app_owner(user_id uuid primary key references auth.users(id));
create table public.horses(id uuid primary key default gen_random_uuid(),name text not null,sex text,birth_date date,sire text,dam text,damsire text,trainer text,affiliation text,photo_url text,external_url text,created_at timestamptz default now());
create table public.races(id uuid primary key default gen_random_uuid(),race_date date not null,venue text not null,race_number integer not null check(race_number between 1 and 12),name text not null,grade text,distance integer,surface text,weather text,track_condition text,finalized boolean not null default false,unique(race_date,venue,race_number));
create table public.race_entries(id uuid primary key default gen_random_uuid(),race_id uuid not null references public.races(id) on delete cascade,horse_id uuid not null references public.horses(id),horse_number integer not null,gate_number integer,jockey text,finish_position integer,popularity integer,odds numeric,status text not null default 'pending' check(status in ('pending','finished','scratched','excluded','dnf','disqualified')),unique(race_id,horse_id),unique(race_id,horse_number),unique(race_id,id));
create table public.predictions(entry_id uuid primary key references public.race_entries(id) on delete cascade,mark text not null check(mark in ('◎','○','▲','△','☆','消','無印')),memo text);
create table public.tickets(id uuid primary key default gen_random_uuid(),race_id uuid not null references public.races(id) on delete cascade,ticket_type text not null,purchase_format text,purchased_at timestamptz default now(),unique(race_id,id));
create table public.ticket_combinations(id uuid primary key default gen_random_uuid(),race_id uuid not null,ticket_id uuid not null,amount integer not null check(amount>0),payout integer not null default 0 check(payout>=0),refund integer not null default 0 check(refund>=0 and refund<=amount),finalized boolean not null default false,foreign key(race_id,ticket_id) references public.tickets(race_id,id) on delete cascade,unique(race_id,id));
create table public.ticket_horses(race_id uuid not null,combination_id uuid not null,entry_id uuid not null,position integer not null check(position>0),primary key(combination_id,position),unique(combination_id,entry_id),foreign key(race_id,combination_id) references public.ticket_combinations(race_id,id) on delete cascade,foreign key(race_id,entry_id) references public.race_entries(race_id,id));
create table public.imports(id uuid primary key default gen_random_uuid(),image_hash text not null unique,imported_at timestamptz default now(),status text not null default 'pending');
alter table public.app_owner enable row level security;
grant select on public.app_owner to authenticated;
create policy "Owner can read own record" on public.app_owner for select to authenticated using(user_id=auth.uid());
do $$ declare t text; begin foreach t in array array['horses','races','race_entries','predictions','tickets','ticket_combinations','ticket_horses','imports'] loop
execute format('alter table public.%I enable row level security',t);
execute format('grant select,insert,update,delete on public.%I to authenticated',t);
execute format('create policy "Owner only" on public.%I for all to authenticated using(exists(select 1 from public.app_owner where user_id=auth.uid())) with check(exists(select 1 from public.app_owner where user_id=auth.uid()))',t);
end loop; end $$;
create or replace function public.add_keiba_ticket(p_race uuid,p_type text,p_entries uuid[],p_amount integer) returns uuid language plpgsql security invoker set search_path=public as $$
declare v_ticket uuid; v_combination uuid; v_entry uuid; v_position integer:=1;
begin
if not exists(select 1 from public.app_owner where user_id=auth.uid()) then raise exception 'Access denied'; end if;
if p_amount is null or p_amount<=0 then raise exception 'Invalid amount'; end if;
if coalesce(cardinality(p_entries),0)=0 then raise exception 'No horses selected'; end if;
foreach v_entry in array p_entries loop
if not exists(select 1 from public.race_entries where id=v_entry and race_id=p_race) then raise exception 'Invalid race entry'; end if;
end loop;
insert into public.tickets(race_id,ticket_type) values(p_race,p_type) returning id into v_ticket;
insert into public.ticket_combinations(race_id,ticket_id,amount) values(p_race,v_ticket,p_amount) returning id into v_combination;
foreach v_entry in array p_entries loop
insert into public.ticket_horses(race_id,combination_id,entry_id,position) values(p_race,v_combination,v_entry,v_position);
v_position:=v_position+1;
end loop;
return v_ticket;
end $$;
revoke all on function public.add_keiba_ticket(uuid,text,uuid[],integer) from public,anon;
grant execute on function public.add_keiba_ticket(uuid,text,uuid[],integer) to authenticated;
`;
export const OWNER='11111111-1111-4111-8111-111111111111';
export const OTHER='22222222-2222-4222-8222-222222222222';
