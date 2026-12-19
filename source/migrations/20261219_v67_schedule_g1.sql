-- Run AFTER the API and v67_auto_g1.sql are deployed and checked.
-- Cloud scheduler; no private API key, browser login token or PC is needed.
begin;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create or replace function keiba_sync.request_feed() returns bigint
language plpgsql security invoker set search_path=pg_catalog as $$
declare v_id bigint;
begin
 if not (select enabled from keiba_sync.settings where id) then return null; end if;
 if not pg_try_advisory_xact_lock(72690672) then return null; end if;
 if exists(select 1 from keiba_sync.requests where finished_at is null and requested_at>now()-interval '10 minutes') then return null; end if;
 select net.http_get(url:='https://zonokeiba.vercel.app/api/g1-feed',headers:='{"Accept":"application/json"}'::jsonb,timeout_milliseconds:=30000) into v_id;
 insert into keiba_sync.requests(request_id) values(v_id);
 update keiba_sync.settings set checked_at=now() where id;return v_id;
end $$;

create or replace function keiba_sync.consume_feeds() returns integer
language plpgsql security invoker set search_path=pg_catalog as $$
declare v_request record;v_response record;v_summary jsonb;v_error text;v_n integer:=0;
begin
 if not (select enabled from keiba_sync.settings where id) then return 0; end if;
 for v_request in select * from keiba_sync.requests where finished_at is null order by requested_at limit 12 for update skip locked loop
  select * into v_response from net._http_response where id=v_request.request_id;
  if not found then
   if v_request.requested_at<now()-interval '10 minutes' then
    update keiba_sync.requests set finished_at=now(),error='応答を確認できません。次回再試行します' where request_id=v_request.request_id;
    update keiba_sync.settings set last_error='公式データの取得がタイムアウトしました。次回再試行します' where id;
   end if;
   continue;
  end if;
  begin
   if v_response.status_code is distinct from 200 or coalesce(v_response.timed_out,false) or v_response.error_msg is not null or v_response.content is null or octet_length(v_response.content)>200000 then raise exception '公式データを取得できません。次回再試行します'; end if;
   v_summary:=keiba_sync.apply_feed(v_response.content::jsonb);
   update keiba_sync.requests set finished_at=now(),summary=v_summary where request_id=v_request.request_id;v_n:=v_n+1;
  exception when others then
   get stacked diagnostics v_error=message_text;
   update keiba_sync.requests set finished_at=now(),error=left(v_error,500) where request_id=v_request.request_id;
   update keiba_sync.settings set last_error=left(v_error,500) where id;
  end;
 end loop;return v_n;
end $$;
revoke all on function keiba_sync.request_feed() from public,anon,authenticated;
revoke all on function keiba_sync.consume_feeds() from public,anon,authenticated;
-- Existing same-name jobs are updated, never duplicated. Times are UTC.
select cron.schedule('zono-g1-fetch-v7','0 * * * *','select keiba_sync.request_feed();');
select cron.schedule('zono-g1-apply-v7','3 * * * *','select keiba_sync.consume_feeds();');
update keiba_sync.settings set enabled=true where id;
select keiba_sync.request_feed();
commit;
-- The initial HTTP request starts after COMMIT; consume it from a second query,
-- or wait until the next hourly xx:03 job. No user data is deleted.
