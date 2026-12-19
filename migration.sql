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
