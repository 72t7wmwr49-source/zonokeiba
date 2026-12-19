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
