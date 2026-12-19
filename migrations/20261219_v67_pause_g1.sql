-- Reversible pause. Keeps all records, settings and scheduled jobs.
update keiba_sync.settings set enabled=false where id;
-- Resume, if wanted: update keiba_sync.settings set enabled=true where id;
