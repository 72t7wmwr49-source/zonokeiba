-- Cumulative v4 + v5 additive update for an existing v2 installation.
-- v2/v3-compatible additive update. No existing row/RPC/policy is removed.
begin;
do $$ begin
 if to_regprocedure('public.create_keiba_ticket_v2(uuid,text,uuid[],integer)') is null then raise exception 'The existing v2 update is required'; end if;
end $$;
alter table public.horses add column if not exists is_provisional boolean not null default false;
alter table public.races add column if not exists financial_finalized boolean not null default false;
alter table public.imports add column if not exists race_id uuid references public.races(id);
alter table public.imports add column if not exists batch_id uuid;
alter table public.imports add column if not exists request_hash text;

create or replace function public.import_keiba_roster_v4(p_request uuid,p_race uuid,p_entries jsonb,p_images jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_row jsonb;v_hash text;v_signature text;v_saved public.imports%rowtype;v_entry uuid;v_horse uuid;v_existing uuid;v_name text;v_number integer;v_gate integer;v_added integer:=0;v_updated integer:=0;
begin
 perform public.keiba_v2_owner();
 if p_request is null or jsonb_typeof(p_entries) is distinct from 'array' or jsonb_typeof(p_images) is distinct from 'array'
  or jsonb_array_length(p_entries) not between 1 and 18 or jsonb_array_length(p_images)>5 then raise exception '出走馬・画像の形式を確認してください'; end if;
 if jsonb_array_length(p_entries)<>(select count(distinct e->>'horse_number') from jsonb_array_elements(p_entries) e) then raise exception '馬番が重複しています'; end if;
 v_signature:=md5(concat_ws('|',p_race::text,p_entries::text,p_images::text));
 insert into public.imports(id,image_hash,status,race_id,batch_id,request_hash) values(p_request,'roster:batch:'||p_request::text,'pending',p_race,p_request,v_signature) on conflict(id) do nothing;
 select * into v_saved from public.imports where id=p_request for update;
 if v_saved.image_hash is distinct from 'roster:batch:'||p_request::text or v_saved.request_hash is distinct from v_signature then raise exception 'この保存は既に実行されています。再読み込みしてください'; end if;
 if v_saved.status='complete' then return jsonb_build_object('race_id',v_saved.race_id,'already_saved',true); end if;
 perform 1 from public.races where id=p_race and deleted_at is null and not finalized for update;
 if not found then raise exception '出馬表を取り込む前にレースの結果確定を解除してください'; end if;
 for v_row in select * from jsonb_array_elements(p_entries) loop
  v_number:=(v_row->>'horse_number')::integer;v_gate:=(v_row->>'gate_number')::integer;v_name:=nullif(trim(v_row->>'name'),'');v_horse:=nullif(v_row->>'horse_id','')::uuid;v_entry:=null;v_existing:=null;
  if v_number is null or v_number not between 1 and 18 or (v_gate is not null and v_gate not between 1 and 8) or v_name is null or length(v_name)>120 or length(v_row->>'jockey')>120 then raise exception '馬番・枠番・馬名・騎手を確認してください'; end if;
  if v_horse is not null and not exists(select 1 from public.horses where id=v_horse) then raise exception '登録済みの馬が見つかりません'; end if;
  select id,horse_id into v_entry,v_existing from public.race_entries where race_id=p_race and horse_number=v_number and deleted_at is null for update;
  if v_entry is not null then
   if exists(select 1 from public.horses where id=v_existing and not is_provisional) then
    if (v_horse is not null and v_horse<>v_existing) or (v_horse is null and not exists(select 1 from public.horses where id=v_existing and name=v_name)) then raise exception '%番は別の馬として登録済みです。登録済みの馬を確認してください',v_number; end if;
   elsif v_horse is not null and v_horse<>v_existing then
    update public.race_entries set horse_id=v_horse where id=v_entry;
   else update public.horses set name=v_name,is_provisional=false where id=v_existing;
   end if;
   update public.race_entries set gate_number=coalesce(v_gate,gate_number),jockey=coalesce(nullif(trim(v_row->>'jockey'),''),jockey) where id=v_entry;
   v_updated:=v_updated+1;
  else
   if v_horse is null then insert into public.horses(name) values(v_name) returning id into v_horse; end if;
   insert into public.race_entries(race_id,horse_id,horse_number,gate_number,jockey) values(p_race,v_horse,v_number,v_gate,nullif(trim(v_row->>'jockey'),''));
   v_added:=v_added+1;
  end if;
 end loop;
 for v_hash in select * from jsonb_array_elements_text(p_images) loop
  if v_hash !~ '^[0-9a-f]{64}$' then raise exception '画像識別子が不正です'; end if;
  insert into public.imports(image_hash,status,race_id,batch_id) values('roster:image:'||p_race::text||':'||v_hash,'complete',p_race,p_request) on conflict(image_hash) do nothing;
 end loop;
 update public.imports set status='complete' where id=p_request;
 return jsonb_build_object('race_id',p_race,'added',v_added,'updated',v_updated);
end $$;

create or replace function public.add_keiba_tickets_v4(p_request uuid,p_race uuid,p_type text,p_format text,p_combinations jsonb)
returns void language plpgsql security invoker set search_path=public as $$
declare v_signature text;v_saved public.imports%rowtype;v_row jsonb;v_entries uuid[];v_before uuid[];
begin
 perform public.keiba_v2_owner();
 if p_request is null or jsonb_typeof(p_combinations) is distinct from 'array' or jsonb_array_length(p_combinations) not between 1 and 300 or p_format is null or p_format not in ('normal','box','formation','axis1','axis2') then raise exception '購入形式・買い目を確認してください'; end if;
 v_signature:=md5(concat_ws('|',p_race::text,p_type,p_format,p_combinations::text));
 insert into public.imports(id,image_hash,status,race_id,batch_id,request_hash) values(p_request,'ticket:batch:'||p_request::text,'pending',p_race,p_request,v_signature) on conflict(id) do nothing;
 select * into v_saved from public.imports where id=p_request for update;
 if v_saved.image_hash is distinct from 'ticket:batch:'||p_request::text or v_saved.request_hash is distinct from v_signature then raise exception 'この保存は既に実行されています。登録済みの馬券を確認してください'; end if;
 if v_saved.status='complete' then return; end if;
 perform 1 from public.races where id=p_race and deleted_at is null and not finalized for update;
 if not found then raise exception '馬券を追加する前にレースの結果確定を解除してください'; end if;
 for v_row in select * from jsonb_array_elements(p_combinations) loop
  if jsonb_typeof(v_row->'entry_ids') is distinct from 'array' then raise exception '買い目の形式を確認してください'; end if;
  select array_agg(value::uuid order by n) into v_entries from jsonb_array_elements_text(v_row->'entry_ids') with ordinality a(value,n);
  select coalesce(array_agg(id),'{}'::uuid[]) into v_before from public.tickets where race_id=p_race;
  perform public.create_keiba_ticket_v2(p_race,p_type,v_entries,(v_row->>'amount')::integer);
  update public.tickets set purchase_format=p_format where race_id=p_race and not(id=any(v_before));
 end loop;
 update public.imports set status='complete' where id=p_request;
end $$;

create or replace function public.save_keiba_results_v4(p_race uuid,p_top jsonb,p_selected jsonb,p_combinations jsonb,p_finalize boolean)
returns void language plpgsql security invoker set search_path=public as $$
declare v_row jsonb;v_number integer;v_rank integer;v_top_numbers integer[]:='{}';v_top_ranks integer[]:='{}';v_selected_ids uuid[]:='{}';v_id uuid;v_status text;v_finish integer;v_index integer;v_seen integer:=0;v_n integer;v_payout integer;v_refund integer;
begin
 perform public.keiba_v2_owner();
 perform 1 from public.races where id=p_race and deleted_at is null for update;
 if not found then raise exception 'レースが見つかりません'; end if;
 if p_finalize is null or jsonb_typeof(p_top) is distinct from 'array' or jsonb_typeof(p_selected) is distinct from 'array' or jsonb_array_length(p_top)>3
  or jsonb_array_length(p_top)<>(select count(distinct t->>'position') from jsonb_array_elements(p_top) t) then raise exception '結果の形式を確認してください'; end if;
 for v_row in select * from jsonb_array_elements(p_top) loop
  v_rank:=(v_row->>'position')::integer;
  if v_rank is null or v_rank not between 1 and 3 or jsonb_typeof(v_row->'numbers') is distinct from 'array' then raise exception '1〜3着の馬番を確認してください'; end if;
  for v_number in select value::integer from jsonb_array_elements_text(v_row->'numbers') a(value) loop
   if v_number=any(v_top_numbers) or not exists(select 1 from public.race_entries where race_id=p_race and horse_number=v_number and deleted_at is null) then raise exception '1〜3着の馬番が重複しているか、出走馬に登録されていません'; end if;
   v_top_numbers:=array_append(v_top_numbers,v_number);v_top_ranks:=array_append(v_top_ranks,v_rank);
  end loop;
 end loop;
 if p_finalize then
  for v_rank in 1..3 loop
   select count(*) into v_n from unnest(v_top_ranks) r where r=v_rank;
   if v_n>0 then if v_rank<>v_seen+1 then raise exception '同着を含む1〜3着の順番を確認してください'; end if;v_seen:=v_seen+v_n;end if;
  end loop;
  if v_seen<3 then raise exception '1〜3着の馬番を入力してください'; end if;
 end if;
 if jsonb_array_length(p_selected)<>(select count(distinct s->>'id') from jsonb_array_elements(p_selected) s)
  or jsonb_array_length(p_selected)<>(select count(*) from public.race_entries e where e.race_id=p_race and e.deleted_at is null and exists(select 1 from public.ticket_horses h join public.ticket_combinations c on c.id=h.combination_id where h.entry_id=e.id and c.deleted_at is null)) then raise exception '購入馬の情報が更新されています。再読み込みしてください'; end if;
 for v_row in select * from jsonb_array_elements(p_selected) loop
  v_id:=(v_row->>'id')::uuid;v_status:=v_row->>'status';v_finish:=(v_row->>'finish_position')::integer;
  select horse_number into v_number from public.race_entries e where e.id=v_id and e.race_id=p_race and e.deleted_at is null and exists(select 1 from public.ticket_horses h join public.ticket_combinations c on c.id=h.combination_id where h.entry_id=e.id and c.deleted_at is null);
  if not found then raise exception '購入馬の情報が一致しません'; end if;
  v_index:=array_position(v_top_numbers,v_number);
  if v_index is not null then
   if (v_finish is not null and v_finish<>v_top_ranks[v_index]) or v_status is null or v_status not in ('pending','finished') then raise exception '%番の1〜3着と購入馬の着順が一致しません',v_number; end if;
   v_status:='finished';v_finish:=v_top_ranks[v_index];
  elsif v_status='finished' then
   if v_finish is null or v_finish not between 4 and 18 then raise exception '%番の着順と1〜3着の入力を確認してください',v_number; end if;
  elsif v_status is null or v_status not in ('pending','scratched','excluded','dnf','disqualified') or v_finish is not null then raise exception '%番の着順・状態を確認してください',v_number;
  end if;
  if p_finalize and v_status='pending' then raise exception '%番の着順・状態を入力してください',v_number; end if;
  update public.race_entries set status=v_status,finish_position=v_finish where id=v_id;
  v_selected_ids:=array_append(v_selected_ids,v_id);
 end loop;
 -- Clear superseded top-three results only; keep unrelated historical results and fields.
 update public.race_entries set status='pending',finish_position=null where race_id=p_race and deleted_at is null and finish_position between 1 and 3 and not(horse_number=any(v_top_numbers)) and not(id=any(v_selected_ids));
 if cardinality(v_top_numbers)>0 then
  for v_index in 1..cardinality(v_top_numbers) loop
   update public.race_entries set status='finished',finish_position=v_top_ranks[v_index] where race_id=p_race and horse_number=v_top_numbers[v_index] and deleted_at is null;
  end loop;
 end if;
 if p_combinations is not null then
  if jsonb_typeof(p_combinations) is distinct from 'array' or jsonb_array_length(p_combinations)<>(select count(*) from public.ticket_combinations where race_id=p_race and deleted_at is null)
   or jsonb_array_length(p_combinations)<>(select count(distinct c->>'id') from jsonb_array_elements(p_combinations) c) then raise exception '購入馬券が更新されています。再読み込みしてください'; end if;
  for v_row in select * from jsonb_array_elements(p_combinations) loop
   v_id:=(v_row->>'id')::uuid;v_payout:=(v_row->>'payout')::integer;v_refund:=(v_row->>'refund')::integer;
   if v_payout is null or v_refund is null or v_payout<0 or v_refund<0 then raise exception '払戻金・返還金を確認してください'; end if;
   update public.ticket_combinations set payout=v_payout,refund=v_refund,finalized=true where id=v_id and race_id=p_race and deleted_at is null and v_refund<=amount and (v_refund<amount or v_payout=0);
   if not found then raise exception '購入馬券または返還金が不正です'; end if;
  end loop;
 end if;
 update public.races set finalized=p_finalize,financial_finalized=exists(select 1 from public.ticket_combinations where race_id=p_race and deleted_at is null) and not exists(select 1 from public.ticket_combinations where race_id=p_race and deleted_at is null and not finalized) where id=p_race;
end $$;

revoke all on function public.import_keiba_roster_v4(uuid,uuid,jsonb,jsonb) from public,anon;
revoke all on function public.add_keiba_tickets_v4(uuid,uuid,text,text,jsonb) from public,anon;
revoke all on function public.save_keiba_results_v4(uuid,jsonb,jsonb,jsonb,boolean) from public,anon;
grant execute on function public.import_keiba_roster_v4(uuid,uuid,jsonb,jsonb) to authenticated;
grant execute on function public.add_keiba_tickets_v4(uuid,uuid,text,text,jsonb) to authenticated;
grant execute on function public.save_keiba_results_v4(uuid,jsonb,jsonb,jsonb,boolean) to authenticated;
notify pgrst,'reload schema';
commit;

-- Additive age/sex update. Apply after v2 and v4; migration.sql includes v4 for convenience.
begin;
do $$ begin
 if to_regprocedure('public.import_keiba_roster_v4(uuid,uuid,jsonb,jsonb)') is null then raise exception 'The v4 additive update is required'; end if;
end $$;
alter table public.horses add column if not exists birth_year integer check(birth_year between 1800 and 2300);
alter table public.race_entries add column if not exists age_at_race integer check(age_at_race between 0 and 40);
alter table public.race_entries add column if not exists sex_at_race text check(sex_at_race in ('牡','牝','セ'));

create or replace function public.set_keiba_entry_info_v5(p_entry uuid,p_age integer,p_sex text,p_preserve boolean)
returns void language plpgsql security invoker set search_path=public as $$
declare v_horse uuid;v_year integer;v_birth integer;v_profile integer;v_sex text;v_race uuid;
begin
 perform public.keiba_v2_owner();
 select race_id into v_race from public.race_entries where id=p_entry and deleted_at is null;
 perform 1 from public.races where id=v_race and deleted_at is null for update;
 if not found then raise exception 'レースが見つかりません'; end if;
 select e.horse_id,extract(year from r.race_date)::integer into v_horse,v_year from public.race_entries e join public.races r on r.id=e.race_id where e.id=p_entry and e.deleted_at is null for update of e;
 if not found then raise exception '出走馬が見つかりません'; end if;
 p_sex:=nullif(trim(p_sex),'');
 if p_preserve is null or (p_age is not null and p_age not between 0 and 40) or (p_sex is not null and p_sex not in ('牡','牝','セ')) then raise exception '性別・年齢を確認してください'; end if;
 select extract(year from birth_date)::integer,birth_year,sex into v_birth,v_profile,v_sex from public.horses where id=v_horse for update;
 if p_age is not null and v_year>=2001 and ((v_birth is not null and v_year-p_age<>v_birth) or (v_profile is not null and v_year-p_age<>v_profile)) then raise exception 'レース時の年齢と登録済みの生年月日・生年が一致しません'; end if;
 if p_sex is not null and ((v_sex='牝' and p_sex in ('牡','セ')) or (v_sex in ('牡','セ') and p_sex='牝')) then raise exception '登録済みの馬と性別が一致しません。別の同名馬でないか確認してください'; end if;
 update public.race_entries set age_at_race=case when p_preserve then coalesce(p_age,age_at_race) else p_age end,sex_at_race=case when p_preserve then coalesce(p_sex,sex_at_race) else p_sex end where id=p_entry;
 -- Gelding is irreversible: an old colt record never reverts a registered gelding.
 if p_sex is not null then update public.horses set sex=case when sex='セ' or p_sex='セ' then 'セ' else coalesce(nullif(trim(sex),''),p_sex) end where id=v_horse; end if;
end $$;

create or replace function public.import_keiba_roster_v5(p_request uuid,p_race uuid,p_entries jsonb,p_images jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_result jsonb;v_row jsonb;v_entry uuid;
begin
 perform public.keiba_v2_owner();
 v_result:=public.import_keiba_roster_v4(p_request,p_race,p_entries,p_images);
 if coalesce((v_result->>'already_saved')::boolean,false) then return v_result; end if;
 for v_row in select * from jsonb_array_elements(p_entries) loop
  select id into v_entry from public.race_entries where race_id=p_race and horse_number=(v_row->>'horse_number')::integer and deleted_at is null;
  perform public.set_keiba_entry_info_v5(v_entry,(v_row->>'age')::integer,v_row->>'sex',true);
 end loop;
 return v_result;
end $$;

create or replace function public.save_keiba_entry_v5(p_race uuid,p_entry uuid,p_horse uuid,p_name text,p_number integer,p_mark text,p_memo text,p_gate integer,p_jockey text,p_age integer,p_sex text)
returns uuid language plpgsql security invoker set search_path=public as $$
declare v_entry uuid;
begin
 perform public.keiba_v2_owner();
 v_entry:=public.save_keiba_entry_v2(p_race,p_entry,p_horse,p_name,p_number,p_mark,p_memo,p_gate,p_jockey);
 perform public.set_keiba_entry_info_v5(v_entry,p_age,p_sex,false);
 return v_entry;
end $$;

revoke all on function public.set_keiba_entry_info_v5(uuid,integer,text,boolean) from public,anon;
revoke all on function public.import_keiba_roster_v5(uuid,uuid,jsonb,jsonb) from public,anon;
revoke all on function public.save_keiba_entry_v5(uuid,uuid,uuid,text,integer,text,text,integer,text,integer,text) from public,anon;
grant execute on function public.set_keiba_entry_info_v5(uuid,integer,text,boolean) to authenticated;
grant execute on function public.import_keiba_roster_v5(uuid,uuid,jsonb,jsonb) to authenticated;
grant execute on function public.save_keiba_entry_v5(uuid,uuid,uuid,text,integer,text,text,integer,text,integer,text) to authenticated;
notify pgrst,'reload schema';
commit;

-- Keep the existing schema and RPC signatures. Add optional market fields to
-- the same atomic roster import. Null/unpublished values preserve saved data.
begin;
create or replace function public.import_keiba_roster_v5(p_request uuid,p_race uuid,p_entries jsonb,p_images jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_result jsonb;v_row jsonb;v_entry uuid;v_odds numeric;v_popularity integer;
begin
 perform public.keiba_v2_owner();
 v_result:=public.import_keiba_roster_v4(p_request,p_race,p_entries,p_images);
 if coalesce((v_result->>'already_saved')::boolean,false) then return v_result; end if;
 for v_row in select * from jsonb_array_elements(p_entries) loop
  v_odds:=nullif(v_row->>'odds','')::numeric;
  v_popularity:=nullif(v_row->>'popularity','')::integer;
  if v_odds is not null and not (v_odds>=1 and v_odds<=999999.9) then raise exception '単勝オッズを確認してください'; end if;
  if v_popularity is not null and (v_popularity not between 1 and 18 or (v_row->>'popularity')::numeric<>v_popularity) then raise exception '人気を確認してください'; end if;
  select id into v_entry from public.race_entries where race_id=p_race and horse_number=(v_row->>'horse_number')::integer and deleted_at is null;
  perform public.set_keiba_entry_info_v5(v_entry,(v_row->>'age')::integer,v_row->>'sex',true);
  update public.race_entries set odds=coalesce(v_odds,odds),popularity=coalesce(v_popularity,popularity) where id=v_entry;
 end loop;
 return v_result;
end $$;
revoke all on function public.import_keiba_roster_v5(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.import_keiba_roster_v5(uuid,uuid,jsonb,jsonb) to authenticated;
notify pgrst,'reload schema';
commit;

-- Allow recording purchased tickets after complete results, preserving original RPC and existing grants.
begin;
create or replace function public.add_keiba_tickets_v4(p_request uuid,p_race uuid,p_type text,p_format text,p_combinations jsonb)
returns void language plpgsql security invoker set search_path=public as $$
declare v_signature text;v_saved public.imports%rowtype;v_row jsonb;v_entries uuid[];v_before uuid[];v_was_finalized boolean;
begin
 perform public.keiba_v2_owner();
 if p_request is null or jsonb_typeof(p_combinations) is distinct from 'array' or jsonb_array_length(p_combinations) not between 1 and 300 or p_format is null or p_format not in ('normal','box','formation','axis1','axis2') then raise exception '購入形式・買い目を確認してください'; end if;
 v_signature:=md5(concat_ws('|',p_race::text,p_type,p_format,p_combinations::text));
 insert into public.imports(id,image_hash,status,race_id,batch_id,request_hash) values(p_request,'ticket:batch:'||p_request::text,'pending',p_race,p_request,v_signature) on conflict(id) do nothing;
 select * into v_saved from public.imports where id=p_request for update;
 if v_saved.image_hash is distinct from 'ticket:batch:'||p_request::text or v_saved.request_hash is distinct from v_signature then raise exception 'この保存は既に実行されています。登録済みの馬券を確認してください'; end if;
 if v_saved.status='complete' then return; end if;
 select finalized into v_was_finalized from public.races where id=p_race and deleted_at is null for update;
 if not found then raise exception 'レースが見つかりません'; end if;
 if v_was_finalized then
  if exists(select 1 from public.race_entries where race_id=p_race and deleted_at is null and status='pending')
   or (select count(*) from public.race_entries where race_id=p_race and deleted_at is null and status='finished' and finish_position between 1 and 3)<3
  then raise exception '全馬の結果が登録されたレースだけ、結果を保持して馬券を追加できます'; end if;
  update public.races set finalized=false where id=p_race;
 end if;
 for v_row in select * from jsonb_array_elements(p_combinations) loop
  if jsonb_typeof(v_row->'entry_ids') is distinct from 'array' then raise exception '買い目の形式を確認してください'; end if;
  select array_agg(value::uuid order by n) into v_entries from jsonb_array_elements_text(v_row->'entry_ids') with ordinality a(value,n);
  select coalesce(array_agg(id),'{}'::uuid[]) into v_before from public.tickets where race_id=p_race;
  perform public.create_keiba_ticket_v2(p_race,p_type,v_entries,(v_row->>'amount')::integer);
  update public.tickets set purchase_format=p_format where race_id=p_race and not(id=any(v_before));
 end loop;
 if v_was_finalized then update public.races set finalized=true,financial_finalized=false where id=p_race; end if;
 update public.imports set status='complete' where id=p_request;
end $$;
notify pgrst,'reload schema';
commit;

-- Additive G1 sync. Does not replace add_keiba_ticket or touch predictions/tickets/money.
-- Apply the existing cumulative migration.sql first. Scheduler is a separate opt-in SQL.
begin;
create schema if not exists keiba_sync;
revoke all on schema keiba_sync from public,anon,authenticated;
create table if not exists keiba_sync.settings(
 id boolean primary key default true check(id),enabled boolean not null default false,
 start_date date not null default (now() at time zone 'Asia/Tokyo')::date,
 checked_at timestamptz,succeeded_at timestamptz,last_error text
);
insert into keiba_sync.settings(id) values(true) on conflict do nothing;
create table if not exists keiba_sync.races(
 race_id uuid primary key references public.races(id),source_key text not null,
 snapshot jsonb not null,updated_at timestamptz not null default now()
);
create table if not exists keiba_sync.requests(
 request_id bigint primary key,requested_at timestamptz not null default now(),
 finished_at timestamptz,error text,summary jsonb
);
alter table keiba_sync.settings enable row level security;
alter table keiba_sync.races enable row level security;
alter table keiba_sync.requests enable row level security;
alter table public.races add column if not exists official_source_url text;
alter table public.races add column if not exists official_synced_at timestamptz;
alter table public.races add column if not exists official_results_at timestamptz;

create or replace function keiba_sync.name_key(p_text text) returns text
language sql immutable strict set search_path=pg_catalog as $$
 select regexp_replace(normalize(p_text,NFKC),'[[:space:]　]+','','g')
$$;

create or replace function keiba_sync.apply_race(p_data jsonb) returns text
language plpgsql security invoker set search_path=pg_catalog as $$
declare
 v_race public.races%rowtype;v_entry public.race_entries%rowtype;v_horse public.horses%rowtype;
 v_row jsonb;v_previous jsonb;v_old jsonb;v_snapshot jsonb;v_horse_id uuid;v_n integer;v_count integer;v_candidates integer;
 v_date date;v_number integer;v_age integer;v_birth integer;v_rank integer;v_sex text;v_name text;v_status text;
 v_complete boolean;v_key text;v_start date;v_result text;v_is_new boolean:=false;
begin
 v_date:=(p_data->>'race_date')::date;v_number:=(p_data->>'race_number')::integer;v_key:=p_data->>'key';
 v_complete:=(p_data->>'result_complete')::boolean;
 if v_date is null or v_date not between (now() at time zone 'Asia/Tokyo')::date-14 and (now() at time zone 'Asia/Tokyo')::date+10
  or v_number is null or v_number not between 1 and 12 or v_key is null or v_key !~ '^[a-z0-9_-]{1,30}$'
  or p_data->>'venue' is null or not(p_data->>'venue'=any(array['札幌','函館','福島','新潟','東京','中山','中京','京都','阪神','小倉']))
  or p_data->>'surface' is null or p_data->>'surface' not in ('芝','ダート')
  or coalesce((p_data->>'distance')::integer,0) not between 800 and 4000
  or coalesce(length(trim(p_data->>'name')),0) not between 1 and 120
  or (p_data->>'weather' is not null and p_data->>'weather' not in ('晴','曇','小雨','雨','小雪','雪'))
  or (p_data->>'track_condition' is not null and p_data->>'track_condition' not in ('良','稍重','重','不良'))
  or p_data->>'grade' is distinct from 'GⅠ' or v_complete is null
  or p_data->>'card_url' is distinct from 'https://www.jra.go.jp/keiba/g1/'||v_key||'/syutsuba.html'
  or jsonb_typeof(p_data->'rows') is distinct from 'array' then raise exception 'GⅠのレース情報を確認できません'; end if;
 v_result:=p_data->>'result_url';
 if v_complete and (v_date>(now() at time zone 'Asia/Tokyo')::date or v_result is null or v_result !~ ('^https://www\.jra\.go\.jp/datafile/seiseki/g1/[a-z0-9_-]+/result/[a-z0-9_-]+'||extract(year from v_date)::integer::text||'\.html$')) then raise exception '公式結果のURL・日付が不正です'; end if;
 v_count:=jsonb_array_length(p_data->'rows');
 if v_count not between 3 and 18 or v_count<>(select count(distinct (x->>'horse_number')::integer) from jsonb_array_elements(p_data->'rows') x)
  or v_count<>(select count(distinct keiba_sync.name_key(x->>'name')) from jsonb_array_elements(p_data->'rows') x) then raise exception '出走馬が重複・不足しています'; end if;
 for v_row in select value from jsonb_array_elements(p_data->'rows') loop
  v_n:=(v_row->>'horse_number')::integer;v_age:=(v_row->>'age')::integer;v_sex:=v_row->>'sex';v_rank:=(v_row->>'finish_position')::integer;v_status:=v_row->>'status';
  if v_n is null or v_n not between 1 and v_count or coalesce((v_row->>'gate_number')::integer,0) not between 1 and 8
   or coalesce(length(trim(v_row->>'name')),0) not between 1 and 120 or length(v_row->>'jockey')>120
   or (v_age is not null and v_age not between 2 and 40) or (v_sex is not null and v_sex not in ('牡','牝','セ'))
   or ((v_row->>'popularity')::integer is not null and (v_row->>'popularity')::integer not between 1 and v_count)
   or ((v_row->>'odds')::numeric is not null and not((v_row->>'odds')::numeric>0 and (v_row->>'odds')::numeric<=1000000)) then raise exception '馬番・枠・馬情報が不正です'; end if;
  if v_complete then
   if v_status is null or v_status not in ('finished','scratched','excluded','dnf','disqualified')
    or (v_status='finished' and (v_rank is null or v_rank not between 1 and 18))
    or (v_status<>'finished' and v_rank is not null) then raise exception '全馬の結果が不完全です'; end if;
  elsif v_status is distinct from 'pending' or v_rank is not null then raise exception '未確定の結果は取り込みません'; end if;
 end loop;
 if v_complete then
  if (select count(*) from jsonb_array_elements(p_data->'rows') x where (x->>'finish_position')::integer<=3)<3 then raise exception '上位3頭が不足しています'; end if;
  if exists(select 1 from (select (x->>'finish_position')::integer rank,rank() over(order by (x->>'finish_position')::integer) expected from jsonb_array_elements(p_data->'rows') x where x->>'status'='finished') s where s.rank<>s.expected) then raise exception '同着を含む着順の並びが不正です'; end if;
 end if;
 select * into v_race from public.races where race_date=v_date and venue=p_data->>'venue' and race_number=v_number for update;
 if found then
  if v_race.deleted_at is not null then return '取消済みのため取込対象外'; end if;
  if v_race.official_results_at is not null and not v_complete then return '結果反映済み（出馬表への逆戻りを防止）'; end if;
  if (v_race.surface is not null and v_race.surface<>p_data->>'surface') or (v_race.distance is not null and v_race.distance<>(p_data->>'distance')::integer) then raise exception '登録済みコースと公式情報が異なります。手入力を保持しました'; end if;
 else
  select start_date into v_start from keiba_sync.settings where id;
  if v_date<v_start then return '自動登録の開始日より前'; end if;
  insert into public.races(race_date,venue,race_number,name,grade,surface,distance) values(v_date,p_data->>'venue',v_number,p_data->>'name','GⅠ',p_data->>'surface',(p_data->>'distance')::integer) returning * into v_race;
  v_is_new:=true;
 end if;
 select snapshot into v_snapshot from keiba_sync.races where race_id=v_race.id for update;
 if exists(select 1 from keiba_sync.races where race_id=v_race.id and source_key<>v_key)
  or exists(select 1 from public.race_entries where race_id=v_race.id and (horse_number>v_count or deleted_at is not null)) then raise exception '登録済みの出走馬と公式情報が異なります'; end if;
 for v_row in select value from jsonb_array_elements(p_data->'rows') loop
  v_n:=(v_row->>'horse_number')::integer;v_name:=trim(v_row->>'name');v_age:=(v_row->>'age')::integer;v_sex:=v_row->>'sex';v_birth:=extract(year from v_date)::integer-v_age;
  select value into v_previous from jsonb_array_elements(v_snapshot->'rows') where (value->>'horse_number')::integer=v_n;
  select * into v_entry from public.race_entries where race_id=v_race.id and horse_number=v_n for update;
  if found then
   select * into v_horse from public.horses where id=v_entry.horse_id;
   if keiba_sync.name_key(v_horse.name)<>keiba_sync.name_key(v_name) then raise exception '%番の馬名が異なります。登録済みの馬・印・馬券を保持しました',v_n; end if;
  else
   select count(*),(array_agg(id))[1] into v_candidates,v_horse_id from public.horses where not is_provisional and keiba_sync.name_key(name)=keiba_sync.name_key(v_name) and (birth_year is null or v_birth is null or birth_year=v_birth) and (sex is null or v_sex is null or sex=v_sex or sex='牡' and v_sex='セ');
   if v_candidates<>1 then insert into public.horses(name,sex,birth_year) values(v_name,v_sex,v_birth) returning id into v_horse_id; end if;
   insert into public.race_entries(race_id,horse_id,horse_number,gate_number,jockey,age_at_race,sex_at_race) values(v_race.id,v_horse_id,v_n,(v_row->>'gate_number')::integer,nullif(v_row->>'jockey',''),v_age,v_sex) returning * into v_entry;
  end if;
  -- Keep manually edited identity/demographics. Market data follows the official publication.
  update public.race_entries set
   gate_number=case when gate_number is null or gate_number=(v_previous->>'gate_number')::integer then coalesce((v_row->>'gate_number')::integer,gate_number) else gate_number end,
   jockey=case when nullif(jockey,'') is null or jockey=v_previous->>'jockey' then coalesce(nullif(v_row->>'jockey',''),jockey) else jockey end,
   age_at_race=coalesce(age_at_race,v_age),sex_at_race=coalesce(sex_at_race,v_sex),
   odds=coalesce((v_row->>'odds')::numeric,odds),popularity=coalesce((v_row->>'popularity')::integer,popularity)
  where id=v_entry.id;
  if v_complete then
   if v_entry.status<>'pending' and (v_entry.status is distinct from v_row->>'status' or v_entry.finish_position is distinct from (v_row->>'finish_position')::integer)
    and (v_previous is null or v_previous->>'status'='pending' or v_entry.status is distinct from v_previous->>'status' or v_entry.finish_position is distinct from (v_previous->>'finish_position')::integer) then raise exception '%番の手入力済み結果と異なります。結果を保持しました',v_n; end if;
   update public.race_entries set status=v_row->>'status',finish_position=(v_row->>'finish_position')::integer where id=v_entry.id;
  end if;
 end loop;
 update public.races set
  weather=case when nullif(weather,'') is null or weather=v_snapshot->>'weather' then coalesce(p_data->>'weather',weather) else weather end,
  track_condition=case when nullif(track_condition,'') is null or track_condition=v_snapshot->>'track_condition' then coalesce(p_data->>'track_condition',track_condition) else track_condition end,
  surface=coalesce(surface,p_data->>'surface'),distance=coalesce(distance,(p_data->>'distance')::integer),grade=coalesce(grade,'GⅠ'),
  finalized=case when v_complete then true else finalized end,official_source_url=case when v_complete then v_result else p_data->>'card_url' end,
  official_synced_at=now(),official_results_at=case when v_complete then now() else official_results_at end
 where id=v_race.id;
 insert into keiba_sync.races(race_id,source_key,snapshot) values(v_race.id,v_key,p_data) on conflict(race_id) do update set snapshot=excluded.snapshot,updated_at=now();
 return case when v_complete then '結果反映' when v_is_new then '出馬表登録' else '出馬表更新' end;
end $$;

create or replace function keiba_sync.apply_feed(p_feed jsonb) returns jsonb
language plpgsql security invoker set search_path=pg_catalog as $$
declare v_row jsonb;v_notes jsonb:='[]';v_error text;v_ok integer:=0;v_generated timestamptz;
begin
 if not pg_try_advisory_xact_lock(72690671) then raise exception '取込実行中'; end if;
 v_generated:=(p_feed->>'generated_at')::timestamptz;
 if p_feed->>'version' is distinct from '1' or p_feed->>'provider' is distinct from 'jra' or v_generated is null
  or v_generated<now()-interval '2 hours' or v_generated>now()+interval '5 minutes'
  or p_feed->>'today' is distinct from ((now() at time zone 'Asia/Tokyo')::date)::text
  or jsonb_typeof(p_feed->'races') is distinct from 'array' or jsonb_array_length(p_feed->'races')>6 then raise exception '公式データが古いか形式が不正です'; end if;
 for v_row in select value from jsonb_array_elements(p_feed->'races') loop
  begin
   v_notes:=v_notes||jsonb_build_array(jsonb_build_object('race',v_row->>'name','status',keiba_sync.apply_race(v_row)));v_ok:=v_ok+1;
  exception when others then
   get stacked diagnostics v_error=message_text;v_notes:=v_notes||jsonb_build_array(jsonb_build_object('race',v_row->>'name','error',left(v_error,250)));
  end;
 end loop;
 update keiba_sync.settings set succeeded_at=now(),last_error=case when exists(select 1 from jsonb_array_elements(v_notes) x where x?'error') then '一部のレースを保留しました。自動取込ログを確認してください' when jsonb_array_length(coalesce(p_feed->'warnings','[]'))>0 then left(p_feed->'warnings'->>0,250) else null end where id;
 return jsonb_build_object('processed',v_ok,'races',v_notes,'warnings',coalesce(p_feed->'warnings','[]'));
end $$;

create or replace function public.keiba_sync_status_v7() returns jsonb
language plpgsql security definer set search_path=pg_catalog as $$
begin
 perform public.keiba_v2_owner();
 return (select jsonb_build_object('enabled',enabled,'checked_at',checked_at,'succeeded_at',succeeded_at,'warning',last_error) from keiba_sync.settings where id);
end $$;
revoke all on all tables in schema keiba_sync from public,anon,authenticated;
revoke all on all functions in schema keiba_sync from public,anon,authenticated;
revoke all on function public.keiba_sync_status_v7() from public,anon;
grant execute on function public.keiba_sync_status_v7() to authenticated;
notify pgrst,'reload schema';
commit;

-- Additive URL registration/update. Original add_keiba_ticket and RLS stay unchanged.
begin;
create or replace function public.import_keiba_roster_v5(p_request uuid,p_race uuid,p_entries jsonb,p_images jsonb)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_result jsonb;v_row jsonb;v_entry uuid;v_odds numeric;v_popularity integer;
begin
 perform public.keiba_v2_owner();
 v_result:=public.import_keiba_roster_v4(p_request,p_race,p_entries,p_images);
 if coalesce((v_result->>'already_saved')::boolean,false) then return v_result; end if;
 for v_row in select * from jsonb_array_elements(p_entries) loop
  v_odds:=nullif(v_row->>'odds','')::numeric;
  v_popularity:=nullif(v_row->>'popularity','')::integer;
  if v_odds is not null and not (v_odds>=1 and v_odds<=999999.9) then raise exception '単勝オッズを確認してください'; end if;
  if v_popularity is not null and (v_popularity not between 1 and 18 or (v_row->>'popularity')::numeric<>v_popularity) then raise exception '人気を確認してください'; end if;
  select id into v_entry from public.race_entries where race_id=p_race and horse_number=(v_row->>'horse_number')::integer and deleted_at is null;
  perform public.set_keiba_entry_info_v5(v_entry,(v_row->>'age')::integer,v_row->>'sex',true);
  update public.race_entries set odds=coalesce(v_odds,odds),popularity=coalesce(v_popularity,popularity) where id=v_entry;
 end loop;
 return v_result;
end $$;
revoke all on function public.import_keiba_roster_v5(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.import_keiba_roster_v5(uuid,uuid,jsonb,jsonb) to authenticated;

alter table public.races add column if not exists entry_source_url text;
alter table public.races add column if not exists entry_source_provider text;
alter table public.races add column if not exists market_updated_at timestamptz;
alter table public.races add column if not exists result_updated_at timestamptz;

create or replace function public.save_keiba_url_v8(p_request uuid,p_source jsonb,p_entries jsonb,p_race uuid default null,p_results boolean default false)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare v_saved public.imports%rowtype;v_race public.races%rowtype;v_signature text;v_date date;v_number integer;v_distance integer;v_entry public.race_entries%rowtype;
 v_id uuid;v_nested uuid;v_name text;v_url text;v_row jsonb;v_rows jsonb:='[]';v_old_name text;v_odds numeric;v_pop integer;v_status text;v_rank integer;v_final boolean;v_financial boolean;
begin
 perform public.keiba_v2_owner();
 if p_request is null or jsonb_typeof(p_source) is distinct from 'object' or jsonb_typeof(p_entries) is distinct from 'array' or p_results is null then raise exception 'URL取込の形式が不正です'; end if;
 v_date:=(p_source->>'race_date')::date;v_number:=(p_source->>'race_number')::integer;v_distance:=(p_source->>'distance')::integer;v_name:=nullif(trim(p_source->>'name'),'');v_url:=p_source->>'url';
 if p_source->>'race_date' is null or p_source->>'race_date' !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' or to_char(v_date,'YYYY-MM-DD')<>p_source->>'race_date'
  or v_number is null or v_number not between 1 and 12 or v_distance is null or v_distance not between 100 and 10000
  or p_source->>'venue' is null or not(p_source->>'venue'=any(array['札幌','函館','福島','新潟','東京','中山','中京','京都','阪神','小倉']))
  or v_name is null or length(v_name)>120 or p_source->>'surface' is null or p_source->>'surface' not in ('芝','ダート','障害')
  or length(p_source->>'weather')>30 or length(p_source->>'grade')>30
  or (p_source->>'track_condition' is not null and p_source->>'track_condition' not in ('良','稍重','重','不良'))
  or v_url is null or length(v_url)>1500 or p_source->>'provider' is null or p_source->>'provider' not in ('jra','netkeiba')
  or (p_source->>'provider'='netkeiba' and v_url !~ '^https://race\.netkeiba\.com/race/shutuba\.html\?race_id=[0-9]{12}$')
  or (p_source->>'provider'='jra' and v_url !~ '^https://(www\.)?jra\.(go\.jp|jp)/(keiba/g1/[a-z0-9_-]+/syutsuba\.html|datafile/seiseki/g1/[a-z0-9_-]+/result/[a-z0-9_-]+[0-9]{4}\.html|datafile/seiseki/replay/20[0-9]{2}/[0-9]{3}\.html|JRADB/access[DS]\.html\?CNAME=[a-zA-Z0-9]{16,80}/[a-zA-Z0-9]{2})$') then raise exception 'レース名・日付・会場・コース・参照元を確認できません。まだ登録していません'; end if;
 if jsonb_array_length(p_entries) not between 1 and 18 or jsonb_array_length(p_entries)<>(select count(distinct (x->>'horse_number')::integer) from jsonb_array_elements(p_entries) x)
  or exists(select 1 from jsonb_array_elements(p_entries) x where (x->>'horse_number')::integer not between 1 and jsonb_array_length(p_entries) or x->>'horse_number' is null) then raise exception '全頭の馬番を確認してください'; end if;
 if p_results then
  if p_source->>'provider'<>'jra' or not(v_url ~ '/result/' or v_url ~ '/replay/20[0-9]{2}/[0-9]{3}\.html$' or v_url ~ '/JRADB/accessS\.html\?') or coalesce((p_source->>'result_complete')::boolean,false)=false then raise exception '公式の全馬結果を確認できません'; end if;
  for v_row in select value from jsonb_array_elements(p_entries) loop
   v_status:=v_row->>'status';v_rank:=(v_row->>'finish_position')::integer;
   if v_status is null or v_status not in ('finished','scratched','excluded','dnf','disqualified') or (v_status='finished' and (v_rank is null or v_rank not between 1 and 18)) or (v_status<>'finished' and v_rank is not null) then raise exception '全馬の着順が不完全です'; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(p_entries) x where (x->>'finish_position')::integer<=3)<3 or exists(select 1 from (select (x->>'finish_position')::integer n,rank() over(order by (x->>'finish_position')::integer) r from jsonb_array_elements(p_entries) x where x->>'status'='finished') s where n<>r) then raise exception '同着を含む公式着順が不完全です'; end if;
 end if;
 v_signature:=md5(concat_ws('|',p_source::text,p_entries::text,p_race::text,p_results::text));
 insert into public.imports(id,image_hash,status,batch_id,request_hash) values(p_request,'race-url:batch:'||p_request,'pending',p_request,v_signature) on conflict(id) do nothing;
 select * into v_saved from public.imports where id=p_request for update;
 if v_saved.image_hash is distinct from 'race-url:batch:'||p_request or v_saved.request_hash is distinct from v_signature then raise exception '同じ保存IDの内容が変わっています。もう一度URLを取得してください'; end if;
 if v_saved.status='complete' then return jsonb_build_object('race_id',v_saved.race_id,'already_saved',true); end if;
 if p_race is null then
  insert into public.races(race_date,venue,race_number,name,surface,distance,weather,track_condition,grade)
   values(v_date,p_source->>'venue',v_number,v_name,p_source->>'surface',v_distance,nullif(p_source->>'weather',''),p_source->>'track_condition',nullif(p_source->>'grade','')) on conflict(race_date,venue,race_number) do nothing;
  select * into v_race from public.races where race_date=v_date and venue=p_source->>'venue' and race_number=v_number for update;
 else select * into v_race from public.races where id=p_race for update;
 end if;
 if v_race.id is null or v_race.deleted_at is not null or v_race.race_date<>v_date or v_race.venue<>p_source->>'venue' or v_race.race_number<>v_number then raise exception '登録先のレースと一致しないか取消済みです。既存データは保持しました'; end if;
 if (v_race.surface is not null and v_race.surface<>p_source->>'surface') or (v_race.distance is not null and v_race.distance<>v_distance) then raise exception '登録済みのコースと取得元が異なります。既存データは保持しました'; end if;
 if exists(select 1 from public.race_entries where race_id=v_race.id and (deleted_at is not null or horse_number>jsonb_array_length(p_entries))) then raise exception '登録済みの出走馬と全頭数が異なります'; end if;
 -- A confirmed spelling difference on the 2026 Japan Cup card; preserve the existing profile name.
 for v_row in select value from jsonb_array_elements(p_entries) loop
  if v_date='2026-11-29' and v_race.venue='東京' and v_number=12 and (v_row->>'horse_number')::integer=18 and v_row->>'name'='エシカルダイヤモンド' then
   select h.name into v_old_name from public.race_entries e join public.horses h on h.id=e.horse_id where e.race_id=v_race.id and e.horse_number=18;
   if v_old_name='エシカルダイヤモン' then v_row:=jsonb_set(v_row,'{name}',to_jsonb(v_old_name)); end if;
  end if;
  select * into v_entry from public.race_entries where race_id=v_race.id and horse_number=(v_row->>'horse_number')::integer;
  if v_entry.id is not null then
   select name into v_old_name from public.horses where id=v_entry.horse_id and not is_provisional;
   if v_old_name is not null and regexp_replace(normalize(v_old_name,NFKC),'[[:space:]　]+','','g')<>regexp_replace(normalize(v_row->>'name',NFKC),'[[:space:]　]+','','g') then raise exception '%番の馬名が登録済み情報と一致しません。印・馬券・着順を保持しました',v_row->>'horse_number'; end if;
  end if;
  if nullif(v_row->>'horse_id','') is not null then
   select name into v_old_name from public.horses where id=(v_row->>'horse_id')::uuid and not is_provisional;
   if v_old_name is null or regexp_replace(normalize(v_old_name,NFKC),'[[:space:]　]+','','g')<>regexp_replace(normalize(v_row->>'name',NFKC),'[[:space:]　]+','','g') then raise exception '登録済みの馬との対応を確認してください'; end if;
  end if;
  v_rows:=v_rows||jsonb_build_array(v_row);
 end loop;
 v_final:=v_race.finalized;v_financial:=v_race.financial_finalized;
 if v_final then update public.races set finalized=false where id=v_race.id; end if;
 v_nested:=md5('race-url-roster:'||p_request)::uuid;
 perform public.import_keiba_roster_v5(v_nested,v_race.id,v_rows,'[]');
 -- Persist market data here as well, including installations with an older v5 wrapper.
 for v_row in select value from jsonb_array_elements(v_rows) loop
  v_odds:=nullif(v_row->>'odds','')::numeric;v_pop:=nullif(v_row->>'popularity','')::integer;
  if (v_odds is not null and not(v_odds>=1 and v_odds<=999999.9)) or (v_pop is not null and (v_pop not between 1 and 18 or (v_row->>'popularity')::numeric<>v_pop)) then raise exception '人気・オッズが不正です'; end if;
  select * into v_entry from public.race_entries where race_id=v_race.id and horse_number=(v_row->>'horse_number')::integer and deleted_at is null;
  update public.race_entries set odds=coalesce(v_odds,odds),popularity=coalesce(v_pop,popularity),status=case when p_results then v_row->>'status' else status end,finish_position=case when p_results then (v_row->>'finish_position')::integer else finish_position end where id=v_entry.id;
 end loop;
 update public.races set name=coalesce(nullif(trim(name),''),v_name),surface=coalesce(surface,p_source->>'surface'),distance=coalesce(distance,v_distance),weather=coalesce(nullif(weather,''),nullif(p_source->>'weather','')),track_condition=coalesce(track_condition,p_source->>'track_condition'),grade=coalesce(nullif(grade,''),nullif(p_source->>'grade','')),
  finalized=v_final or p_results,financial_finalized=v_financial,entry_source_url=v_url,entry_source_provider=p_source->>'provider',market_updated_at=now(),result_updated_at=case when p_results then now() else result_updated_at end where id=v_race.id;
 update public.imports set status='complete',race_id=v_race.id where id=p_request;
 return jsonb_build_object('race_id',v_race.id,'entries',jsonb_array_length(p_entries),'results_updated',p_results,'market_count',(select count(*) from jsonb_array_elements(p_entries) x where x->>'odds' is not null and x->>'popularity' is not null));
end $$;
revoke all on function public.save_keiba_url_v8(uuid,jsonb,jsonb,uuid,boolean) from public,anon;
grant execute on function public.save_keiba_url_v8(uuid,jsonb,jsonb,uuid,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
