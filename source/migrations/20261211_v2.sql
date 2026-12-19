-- Existing installation only. Additive, repeatable migration: no table/RPC reset or data removal.
begin;
do $$ begin
  if to_regclass('public.races') is null or to_regclass('public.ticket_horses') is null then
    raise exception 'Existing ZONO KEIBA schema is required';
  end if;
  if to_regprocedure('public.add_keiba_ticket(uuid,text,uuid[],integer)') is null
     and to_regprocedure('public.add_keiba_ticket(uuid,text,integer,uuid[])') is null then
    raise exception 'Existing add_keiba_ticket RPC is required';
  end if;
end $$;
alter table public.races add column if not exists deleted_at timestamptz;
alter table public.race_entries add column if not exists deleted_at timestamptz;
alter table public.ticket_combinations add column if not exists deleted_at timestamptz;
create index if not exists keiba_entries_horse_idx on public.race_entries(horse_id);
create index if not exists keiba_combo_race_idx on public.ticket_combinations(race_id);
create index if not exists keiba_horses_entry_idx on public.ticket_horses(entry_id);

create or replace function public.keiba_v2_owner() returns void
language plpgsql security invoker set search_path=public as $$
begin
  if not exists(select 1 from public.app_owner where user_id=auth.uid()) then
    raise exception 'Access denied' using errcode='42501';
  end if;
end $$;

-- Preserves either existing signature and return value. Explicit positional types avoid
-- PostgREST ambiguity if both historical add_keiba_ticket overloads are installed.
create or replace function public.create_keiba_ticket_v2(p_race uuid,p_type text,p_entries uuid[],p_amount integer)
returns void language plpgsql security invoker set search_path=public as $$
begin
  perform public.keiba_v2_owner();
  perform 1 from public.races where id=p_race and deleted_at is null and not finalized for update;
  if not found then raise exception '未確定のレースを選択してください'; end if;
  if p_type is null or p_type not in ('単勝','複勝','馬連','ワイド','馬単','3連複','3連単')
     or p_amount is null or p_amount<100 or p_amount%100<>0
     or coalesce(cardinality(p_entries),0)<>(case when p_type in ('単勝','複勝') then 1 when p_type in ('3連複','3連単') then 3 else 2 end)
     or (select count(distinct x) from unnest(p_entries) x)<>cardinality(p_entries)
     or (select count(*) from public.race_entries where id=any(p_entries) and race_id=p_race and deleted_at is null)<>cardinality(p_entries)
  then raise exception '買い目・券種・金額を確認してください'; end if;
  if to_regprocedure('public.add_keiba_ticket(uuid,text,uuid[],integer)') is not null then
    execute 'select public.add_keiba_ticket($1::uuid,$2::text,$3::uuid[],$4::integer)' using p_race,p_type,p_entries,p_amount;
  else
    execute 'select public.add_keiba_ticket($1::uuid,$2::text,$3::integer,$4::uuid[])' using p_race,p_type,p_amount,p_entries;
  end if;
end $$;

create or replace function public.save_keiba_entry_v2(
  p_race uuid,p_entry uuid,p_horse uuid,p_name text,p_number integer,p_mark text,
  p_memo text,p_gate integer,p_jockey text
) returns uuid language plpgsql security invoker set search_path=public as $$
declare v_horse uuid:=p_horse; v_entry uuid:=p_entry;
begin
  perform public.keiba_v2_owner();
  perform 1 from public.races where id=p_race and deleted_at is null for update;
  if not found then raise exception 'レースが見つかりません'; end if;
  if p_number is null or p_number not between 1 and 18 or (p_gate is not null and p_gate not between 1 and 8)
     or p_mark is null or p_mark not in ('無印','◎','○','▲','△','☆','消') then raise exception '馬番・枠番・予想印を確認してください'; end if;
  if p_entry is not null then
    select horse_id into v_horse from public.race_entries where id=p_entry and race_id=p_race and deleted_at is null for update;
    if not found then raise exception '出走馬が見つかりません'; end if;
    update public.race_entries set horse_number=p_number,gate_number=p_gate,jockey=nullif(trim(p_jockey),'') where id=p_entry;
  else
    if exists(select 1 from public.races where id=p_race and finalized) then
      raise exception '出走馬を追加する前に、結果確定を解除してください';
    end if;
    if v_horse is null then
      if nullif(trim(p_name),'') is null then raise exception '馬名を入力してください'; end if;
      insert into public.horses(name) values(trim(p_name)) returning id into v_horse;
    elsif not exists(select 1 from public.horses where id=v_horse) then raise exception '馬が見つかりません';
    end if;
    insert into public.race_entries(race_id,horse_id,horse_number,gate_number,jockey)
      values(p_race,v_horse,p_number,p_gate,nullif(trim(p_jockey),'')) returning id into v_entry;
  end if;
  insert into public.predictions(entry_id,mark,memo) values(v_entry,p_mark,nullif(trim(p_memo),''))
    on conflict(entry_id) do update set mark=excluded.mark,memo=excluded.memo;
  return v_entry;
end $$;

-- All registered results are committed together. A stale/incomplete form fails atomically.
create or replace function public.save_keiba_results_v2(p_race uuid,p_entries jsonb,p_combinations jsonb,p_finalize boolean)
returns void language plpgsql security invoker set search_path=public as $$
declare v jsonb; v_id uuid; v_status text; v_finish integer; v_refund integer; v_payout integer;
begin
  perform public.keiba_v2_owner();
  perform 1 from public.races where id=p_race and deleted_at is null for update;
  if not found then raise exception 'レースが見つかりません'; end if;
  if p_finalize is null or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_typeof(p_combinations) is distinct from 'array' then raise exception '結果の形式が不正です'; end if;
  if jsonb_array_length(p_entries)<>(select count(*) from public.race_entries where race_id=p_race and deleted_at is null)
     or jsonb_array_length(p_entries)<>(select count(distinct x->>'id') from jsonb_array_elements(p_entries) x)
     or jsonb_array_length(p_combinations)<>(select count(*) from public.ticket_combinations where race_id=p_race and deleted_at is null)
     or jsonb_array_length(p_combinations)<>(select count(distinct x->>'id') from jsonb_array_elements(p_combinations) x)
  then raise exception 'データが更新されています。再読み込みしてから保存してください'; end if;
  for v in select * from jsonb_array_elements(p_entries) loop
    v_id:=(v->>'id')::uuid; v_status:=v->>'status'; v_finish:=(v->>'finish_position')::integer;
    if v_status is null or v_status not in ('pending','finished','scratched','excluded','dnf','disqualified')
       or (v_status='finished' and (v_finish is null or v_finish not between 1 and 18))
       or (v_status<>'finished' and v_finish is not null)
       or (p_finalize and v_status='pending')
       or ((v->>'popularity')::integer is not null and (v->>'popularity')::integer not between 1 and 18)
       or ((v->>'odds')::numeric is not null and ((v->>'odds')::numeric<0 or (v->>'odds')::numeric='NaN'::numeric))
    then raise exception '着順・状態・人気・オッズを確認してください'; end if;
    update public.race_entries set status=v_status,finish_position=v_finish,popularity=(v->>'popularity')::integer,odds=(v->>'odds')::numeric
      where id=v_id and race_id=p_race and deleted_at is null;
    if not found then raise exception '出走馬が更新されています'; end if;
  end loop;
  for v in select * from jsonb_array_elements(p_combinations) loop
    v_id:=(v->>'id')::uuid; v_payout:=(v->>'payout')::integer; v_refund:=(v->>'refund')::integer;
    if v_payout is null or v_refund is null or v_payout<0 or v_refund<0 then raise exception '払戻金・返還金を確認してください'; end if;
    update public.ticket_combinations set payout=v_payout,refund=v_refund,finalized=p_finalize
      where id=v_id and race_id=p_race and deleted_at is null and v_refund<=amount and (v_refund<amount or v_payout=0);
    if not found then raise exception '買い目が更新されたか、返還金が購入金額を超えています'; end if;
  end loop;
  update public.races set finalized=p_finalize where id=p_race;
end $$;

-- Edits create a new version; original ticket/combination/horse links remain restorable.
create or replace function public.replace_keiba_combination_v2(p_id uuid,p_type text,p_entries uuid[],p_amount integer,p_payout integer,p_refund integer)
returns uuid language plpgsql security invoker set search_path=public as $$
declare v_old public.ticket_combinations%rowtype; v_ticket uuid; v_new uuid; v_race uuid; v_entry uuid; v_i integer:=0;
begin
  perform public.keiba_v2_owner();
  select race_id into v_race from public.ticket_combinations where id=p_id and deleted_at is null;
  perform 1 from public.races where id=v_race and deleted_at is null for update;
  if not found then raise exception 'レースが見つかりません'; end if;
  select * into v_old from public.ticket_combinations where id=p_id and deleted_at is null for update;
  if not found then raise exception '買い目が更新されています'; end if;
  if p_type is null or p_type not in ('単勝','複勝','馬連','ワイド','馬単','3連複','3連単')
    or p_amount is null or p_amount<100 or p_amount%100<>0 or p_payout is null or p_payout<0 or p_refund is null or p_refund<0 or p_refund>p_amount or (p_refund=p_amount and p_payout>0)
    or coalesce(cardinality(p_entries),0)<>(case when p_type in ('単勝','複勝') then 1 when p_type in ('3連複','3連単') then 3 else 2 end)
    or (select count(distinct x) from unnest(p_entries) x)<>cardinality(p_entries)
    or (select count(*) from public.race_entries where race_id=v_old.race_id and deleted_at is null and id=any(p_entries))<>cardinality(p_entries)
  then raise exception '券種・買い目・金額を確認してください'; end if;
  insert into public.tickets(race_id,ticket_type,purchase_format,purchased_at)
    select race_id,p_type,purchase_format,purchased_at from public.tickets where id=v_old.ticket_id returning id into v_ticket;
  insert into public.ticket_combinations(race_id,ticket_id,amount,payout,refund,finalized)
    values(v_old.race_id,v_ticket,p_amount,p_payout,p_refund,v_old.finalized) returning id into v_new;
  foreach v_entry in array p_entries loop
    v_i:=v_i+1;
    insert into public.ticket_horses(race_id,combination_id,entry_id,position) values(v_old.race_id,v_new,v_entry,v_i);
  end loop;
  update public.ticket_combinations set deleted_at=now() where id=p_id;
  return v_new;
end $$;

create or replace function public.archive_keiba_v2(p_kind text,p_id uuid,p_archive boolean)
returns void language plpgsql security invoker set search_path=public as $$
declare v_race uuid; v_deleted timestamptz:=case when p_archive then now() else null end;
begin
  perform public.keiba_v2_owner();
  if p_archive is null then raise exception '操作が不正です'; end if;
  if p_kind='race' then
    update public.races set deleted_at=v_deleted where id=p_id;
  elsif p_kind in ('entry','combination') then
    if p_kind='entry' then select race_id into v_race from public.race_entries where id=p_id;
    else select race_id into v_race from public.ticket_combinations where id=p_id; end if;
    perform 1 from public.races where id=v_race and deleted_at is null for update;
    if not found then raise exception 'レースが見つかりません'; end if;
    if p_kind='entry' then
      if p_archive and exists(select 1 from public.ticket_horses h join public.ticket_combinations c on c.id=h.combination_id where h.entry_id=p_id and c.deleted_at is null) then
        raise exception '購入馬券がある馬は取消できません。先に馬券を取り消してください';
      end if;
      update public.race_entries set deleted_at=v_deleted where id=p_id;
    else
      if not p_archive and exists(select 1 from public.ticket_horses h join public.race_entries e on e.id=h.entry_id where h.combination_id=p_id and e.deleted_at is not null) then
        raise exception '先に出走馬を復元してください';
      end if;
      update public.ticket_combinations set deleted_at=v_deleted where id=p_id;
    end if;
  else raise exception '操作対象が不正です'; end if;
  if not found then raise exception '対象が見つかりません'; end if;
end $$;

-- All new RPCs use the caller's existing RLS policies, with explicit owner checks.
revoke all on function public.keiba_v2_owner() from public,anon;
revoke all on function public.create_keiba_ticket_v2(uuid,text,uuid[],integer) from public,anon;
revoke all on function public.save_keiba_entry_v2(uuid,uuid,uuid,text,integer,text,text,integer,text) from public,anon;
revoke all on function public.save_keiba_results_v2(uuid,jsonb,jsonb,boolean) from public,anon;
revoke all on function public.replace_keiba_combination_v2(uuid,text,uuid[],integer,integer,integer) from public,anon;
revoke all on function public.archive_keiba_v2(text,uuid,boolean) from public,anon;
grant execute on function public.keiba_v2_owner() to authenticated;
grant execute on function public.create_keiba_ticket_v2(uuid,text,uuid[],integer) to authenticated;
grant execute on function public.save_keiba_entry_v2(uuid,uuid,uuid,text,integer,text,text,integer,text) to authenticated;
grant execute on function public.save_keiba_results_v2(uuid,jsonb,jsonb,boolean) to authenticated;
grant execute on function public.replace_keiba_combination_v2(uuid,text,uuid[],integer,integer,integer) to authenticated;
grant execute on function public.archive_keiba_v2(text,uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
