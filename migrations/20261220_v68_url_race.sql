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
