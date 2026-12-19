-- Run separately, a few seconds AFTER the scheduler SQL has committed.
select keiba_sync.consume_feeds() as applied_responses;
select enabled,start_date,checked_at,succeeded_at,last_error from keiba_sync.settings;
select jobname,schedule,active from cron.job where jobname in ('zono-g1-fetch-v7','zono-g1-apply-v7') order by jobname;
select request_id,requested_at,finished_at,error,summary from keiba_sync.requests order by requested_at desc limit 5;
select r.race_date,r.venue,r.race_number,r.name,r.official_synced_at,r.official_results_at,
 count(e.id) filter(where e.deleted_at is null) as entries,
 count(e.id) filter(where e.deleted_at is null and e.status='pending') as pending_results
from public.races r left join public.race_entries e on e.race_id=r.id
where r.official_synced_at is not null and r.deleted_at is null
group by r.id order by r.race_date desc;
