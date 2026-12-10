create or replace function public.add_keiba_ticket(p_race uuid,p_type text,p_amount integer,p_entries uuid[]) returns uuid language plpgsql security invoker set search_path = public as $$
declare t uuid; c uuid; e uuid; i integer := 0;
begin
if not exists(select 1 from public.app_owner where user_id=auth.uid()) then raise exception 'Not authorized'; end if;
if p_amount < 100 or p_amount % 100 <> 0 or p_type not in ('単勝','複勝','馬連','ワイド','馬単','3連複','3連単') or cardinality(p_entries) <> case when p_type in ('単勝','複勝') then 1 when p_type in ('3連複','3連単') then 3 else 2 end then raise exception 'Invalid ticket'; end if;
insert into public.tickets(race_id,ticket_type) values(p_race,p_type) returning id into t;
insert into public.ticket_combinations(race_id,ticket_id,amount) values(p_race,t,p_amount) returning id into c;
foreach e in array p_entries loop i:=i+1; insert into public.ticket_horses(race_id,combination_id,entry_id,position) values(p_race,c,e,i); end loop;
return c;
end $$;
revoke all on function public.add_keiba_ticket(uuid,text,integer,uuid[]) from public,anon;
grant execute on function public.add_keiba_ticket(uuid,text,integer,uuid[]) to authenticated;
