// pg_cron and pg_net transport doubles. Hosted extension setup is checked separately.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {database} from './database.mjs';
export async function schedulerTests(){
 const db=await database();await db.exec('reset role');await db.exec(await readFile(new URL('../migration.sql',import.meta.url),'utf8'));await db.exec(await readFile(new URL('../migrations/20261219_v67_auto_g1.sql',import.meta.url),'utf8'));
 await db.exec(`create schema net;create schema cron;
 create table net._http_response(id bigint primary key,status_code integer,timed_out boolean default false,error_msg text,content text);
 create table net.test_requests(id bigint generated always as identity primary key,url text,headers jsonb,timeout integer);
 create function net.http_get(url text,headers jsonb,timeout_milliseconds integer) returns bigint language sql as $$insert into net.test_requests(url,headers,timeout) values(url,headers,timeout_milliseconds) returning id$$;
 create table cron.test_jobs(name text primary key,schedule text,command text);
 create function cron.schedule(p_name text,p_schedule text,p_command text) returns bigint language plpgsql as $$begin insert into cron.test_jobs values(p_name,p_schedule,p_command) on conflict(name) do update set schedule=excluded.schedule,command=excluded.command;return 1;end$$;`);
 const sql=(await readFile(new URL('../migrations/20261219_v67_schedule_g1.sql',import.meta.url),'utf8')).replace(/^create extension[^;]+;\s*/gm,'');
 let checks=0;const ok=async(name,fn)=>{await fn();checks++;console.log('PASS',name);};
 await db.exec(sql);await db.exec(sql);
 await ok('再実行してもジョブを重複登録せず、毎時の取得・適用時刻が分かれる',async()=>{assert.equal((await db.query('select count(*) n from cron.test_jobs')).rows[0].n,2);assert.deepEqual((await db.query('select schedule from cron.test_jobs order by name')).rows.map(x=>x.schedule),['3 * * * *','0 * * * *']);assert.equal((await db.query('select count(*) n from net.test_requests')).rows[0].n,1);});
 await ok('送信先は固定の公開フィードで、所有者トークン・秘密鍵・個人データを送らない',async()=>{const r=(await db.query('select * from net.test_requests')).rows[0];assert.equal(r.url,'https://zonokeiba.vercel.app/api/g1-feed');assert.deepEqual(r.headers,{Accept:'application/json'});assert.equal(r.timeout,30000);});
 await ok('未着応答を待ち、完了した応答は一度だけ適用',async()=>{assert.equal((await db.query('select keiba_sync.consume_feeds() n')).rows[0].n,0);const today=(await db.query("select (now() at time zone 'Asia/Tokyo')::date::text d")).rows[0].d;await db.query('insert into net._http_response(id,status_code,content) values(1,200,$1)',[JSON.stringify({version:1,provider:'jra',generated_at:new Date().toISOString(),today,races:[],warnings:[]})]);assert.equal((await db.query('select keiba_sync.consume_feeds() n')).rows[0].n,1);assert.equal((await db.query('select keiba_sync.consume_feeds() n')).rows[0].n,0);assert.ok((await db.query('select finished_at from keiba_sync.requests where request_id=1')).rows[0].finished_at);});
 await ok('HTMLエラーページ・503・古い応答を保存せず、次回の再取得を許可',async()=>{for(const [status,content]of [[503,'error'],[200,'<html>not json</html>'],[200,JSON.stringify({version:1,provider:'jra',generated_at:'2020-01-01T00:00:00Z',races:[]})]]){const id=(await db.query('select keiba_sync.request_feed() n')).rows[0].n;await db.query('insert into net._http_response(id,status_code,content) values($1,$2,$3)',[id,status,content]);assert.equal((await db.query('select keiba_sync.consume_feeds() n')).rows[0].n,0);assert.ok((await db.query('select error from keiba_sync.requests where request_id=$1',[id])).rows[0].error);}assert.equal((await db.query('select count(*) n from public.races')).rows[0].n,0);});
 await ok('応答消失はタイムアウトとして記録し、停止設定では通信・書込を行わない',async()=>{const id=(await db.query('select keiba_sync.request_feed() n')).rows[0].n;await db.query("update keiba_sync.requests set requested_at=now()-interval '11 minutes' where request_id=$1",[id]);await db.query('select keiba_sync.consume_feeds()');assert.ok((await db.query('select error from keiba_sync.requests where request_id=$1',[id])).rows[0].error);await db.exec('update keiba_sync.settings set enabled=false');assert.equal((await db.query('select keiba_sync.request_feed() n')).rows[0].n,null);assert.equal((await db.query('select keiba_sync.consume_feeds() n')).rows[0].n,0);});
 await db.close();console.log('G1 SCHEDULER:',checks,'checks passed (transport doubles)');return checks;
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/tests/g1-scheduler.mjs'))await schedulerTests();
