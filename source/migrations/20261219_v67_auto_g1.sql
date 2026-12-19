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
  or (p_data->>'card_source_url' is not null and p_data->>'card_source_url' is distinct from p_data->>'card_url' and p_data->>'card_source_url' !~ '^https://www\.jra\.go\.jp/JRADB/accessD\.html\?CNAME=[a-zA-Z0-9]{16,80}/[a-zA-Z0-9]{2}$')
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
  finalized=case when v_complete then true else finalized end,official_source_url=case when v_complete then v_result else coalesce(p_data->>'card_source_url',p_data->>'card_url') end,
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
