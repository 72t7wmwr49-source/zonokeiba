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
