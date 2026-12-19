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
