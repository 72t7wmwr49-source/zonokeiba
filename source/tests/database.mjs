import {PGlite} from '@electric-sql/pglite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import {schema,OWNER,OTHER} from './schema.mjs';
export async function database(seedBeforeMigration=false){
  const db=new PGlite();await db.exec(schema);
  await db.query('insert into auth.users(id) values($1),($2)',[OWNER,OTHER]);
  await db.query('insert into public.app_owner values($1)',[OWNER]);
  if(seedBeforeMigration){
    await db.query("select set_config('request.jwt.claim.sub',$1,false)",[OWNER]);
    await db.exec("insert into races(id,race_date,venue,race_number,name,finalized) values('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','2020-01-01','東京',1,'既存記録',true); insert into horses(id,name) values('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','既存馬'); insert into race_entries(id,race_id,horse_id,horse_number,status,finish_position) values('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',1,'finished',1); insert into predictions(entry_id,mark,memo) values('cccccccc-cccc-4ccc-8ccc-cccccccccccc','◎','元の予想'); select add_keiba_ticket('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','単勝',array['cccccccc-cccc-4ccc-8ccc-cccccccccccc'::uuid],100); update ticket_combinations set payout=500,finalized=true; insert into imports(image_hash) values('existing-test-image');");
  }
  const tables=['horses','races','race_entries','predictions','tickets','ticket_combinations','ticket_horses','imports'];
  const snapshot={};for(const table of tables)snapshot[table]=(await db.query(`select * from ${table}`)).rows;
  const migration=await readFile(new URL('../migrations/20261211_v2.sql',import.meta.url),'utf8');
  const before=(await db.query("select pg_get_functiondef('public.add_keiba_ticket(uuid,text,uuid[],integer)'::regprocedure) d")).rows[0].d;
  await db.exec(migration);await db.exec(migration);
  for(const table of tables){const after=(await db.query(`select * from ${table}`)).rows.map(({deleted_at,...row})=>row);assert.deepEqual(after,snapshot[table],`migration retains ${table}`);}
  assert.equal((await db.query("select pg_get_functiondef('public.add_keiba_ticket(uuid,text,uuid[],integer)'::regprocedure) d")).rows[0].d,before,'existing RPC is untouched');
  await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[OWNER]);
  return db;
}
export async function rpc(db,name,args){
  const keys=Object.keys(args);return db.query(`select public.${name}(${keys.map((k,i)=>`${k} => $${i+1}`).join(',')}) value`,Object.values(args));
}
export async function databaseTests(){
  const legacy=await database(true);await legacy.close();console.log('PASS 既存行・金額・着順・予想を維持して移行を2回実行');
  const db=await database();let passed=1;
  const ok=async(name,fn)=>{await fn();passed++;console.log('PASS',name);};
  const r=(await db.query("insert into races(race_date,venue,race_number,name) values('2026-11-01','東京',11,'検証専用レース') returning id")).rows[0].id;
  const add=async(name,number)=> (await rpc(db,'save_keiba_entry_v2',{p_race:r,p_entry:null,p_horse:null,p_name:name,p_number:number,p_mark:'◎',p_memo:'テスト',p_gate:1,p_jockey:'テスト騎手'})).rows[0].value;
  const e1=await add('検証馬A',1),e2=await add('検証馬B',2);
  await ok('出走馬と予想の保存は一括',async()=>assert.equal((await db.query('select count(*) n from predictions')).rows[0].n,2));
  await ok('重複馬番のエラーで新規馬もロールバック',async()=>{await assert.rejects(add('失敗する馬',1));assert.equal((await db.query('select count(*) n from horses')).rows[0].n,2);});
  const create={p_race:r,p_type:'馬連',p_entries:[e1,e2],p_amount:200};
  await rpc(db,'create_keiba_ticket_v2',create);
  const c=(await db.query('select * from ticket_combinations')).rows[0];
  await ok('同じ買い目の追加購入を保持',async()=>{await rpc(db,'create_keiba_ticket_v2',create);assert.equal((await db.query('select count(*) n from ticket_combinations')).rows[0].n,2);});
  await ok('不正な券種・頭数・金額を拒否',async()=>{for(const x of [{p_type:'不正'},{p_entries:[e1,e1]},{p_amount:150},{p_entries:[]},{p_amount:null}])await assert.rejects(rpc(db,'create_keiba_ticket_v2',{...create,...x}));});
  await ok('購入馬券のある出走馬は取消不可',()=>assert.rejects(rpc(db,'archive_keiba_v2',{p_kind:'entry',p_id:e1,p_archive:true})));
  const results={p_race:r,p_entries:JSON.stringify([{id:e1,status:'finished',finish_position:1,odds:2.3,popularity:1},{id:e2,status:'scratched',finish_position:null,odds:null,popularity:null}]),p_combinations:JSON.stringify((await db.query('select * from ticket_combinations')).rows.map(c=>({id:c.id,payout:0,refund:200}))),p_finalize:true};
  await ok('不正な返還時は全結果がロールバック',async()=>{const bad=JSON.parse(results.p_combinations);bad[1].refund=201;await assert.rejects(rpc(db,'save_keiba_results_v2',{...results,p_combinations:JSON.stringify(bad)}));assert.equal((await db.query('select status from race_entries where id=$1',[e1])).rows[0].status,'pending');});
  await ok('未確定の馬・不正着順・不正ID・古いフォームを拒否',async()=>{const es=JSON.parse(results.p_entries);for(const change of [{status:'pending',finish_position:null},{status:'finished',finish_position:null},{id:OTHER},{odds:-1}])await assert.rejects(rpc(db,'save_keiba_results_v2',{...results,p_entries:JSON.stringify([{...es[0],...change},es[1]])}));await assert.rejects(rpc(db,'save_keiba_results_v2',{...results,p_combinations:'[]'}));});
  await ok('正常な着順・全額返還の保存',async()=>{await rpc(db,'save_keiba_results_v2',results);assert.equal((await db.query('select finalized from races where id=$1',[r])).rows[0].finalized,true);});
  await ok('確定レースへの追加購入を拒否',()=>assert.rejects(rpc(db,'create_keiba_ticket_v2',create)));
  await ok('確定レースへの出走馬追加を拒否',()=>assert.rejects(add('確定後の追加',3)));
  await ok('買い目編集は元データを残し新バージョンを作成',async()=>{const newId=(await rpc(db,'replace_keiba_combination_v2',{p_id:c.id,p_type:'単勝',p_entries:[e1],p_amount:100,p_payout:500,p_refund:0})).rows[0].value;assert.ok(newId!==c.id);assert.ok((await db.query('select deleted_at from ticket_combinations where id=$1',[c.id])).rows[0].deleted_at);assert.equal((await db.query('select count(*) n from ticket_horses where combination_id=$1',[c.id])).rows[0].n,2);});
  await ok('取消・復元は行を削除しない',async()=>{const n=(await db.query('select count(*) n from ticket_combinations')).rows[0].n;for(const archive of [true,false])await rpc(db,'archive_keiba_v2',{p_kind:'race',p_id:r,p_archive:archive});assert.equal((await db.query('select count(*) n from ticket_combinations')).rows[0].n,n);});
  await ok('非所有者の全RPCと直接更新はRLSで拒否',async()=>{await db.query("select set_config('request.jwt.claim.sub',$1,false)",[OTHER]);assert.equal((await db.query('select * from races')).rows.length,0);assert.equal((await db.query("update horses set name='不正更新' returning id")).rows.length,0);for(const [name,args] of [['create_keiba_ticket_v2',create],['save_keiba_results_v2',results],['archive_keiba_v2',{p_kind:'race',p_id:r,p_archive:true}],['save_keiba_entry_v2',{p_race:r,p_entry:null,p_horse:null,p_name:'不正',p_number:3,p_mark:'◎',p_memo:'',p_gate:null,p_jockey:''}],['replace_keiba_combination_v2',{p_id:c.id,p_type:'単勝',p_entries:[e1],p_amount:100,p_payout:0,p_refund:0}]])await assert.rejects(rpc(db,name,args));});
  await ok('匿名ユーザーは読取・RPC実行不可',async()=>{await db.exec('reset role; set role anon');await assert.rejects(db.query('select * from races'));await assert.rejects(rpc(db,'archive_keiba_v2',{p_kind:'race',p_id:r,p_archive:true}));});
  await ok('同名RPCが両方の引数順で存在しても互換動作',async()=>{await db.exec('reset role');await db.exec("create function public.add_keiba_ticket(p_race uuid,p_type text,p_amount integer,p_entries uuid[]) returns uuid language sql security invoker as $$ select public.add_keiba_ticket(p_race::uuid,p_type::text,p_entries::uuid[],p_amount::integer) $$; grant execute on function public.add_keiba_ticket(uuid,text,integer,uuid[]) to authenticated;");await db.exec('set role authenticated');await db.query("select set_config('request.jwt.claim.sub',$1,false)",[OWNER]);await db.query('update races set finalized=false where id=$1',[r]);await rpc(db,'create_keiba_ticket_v2',create);});
  await ok('旧引数順のRPCのみでもラッパーが互換動作',async()=>{await db.exec('reset role');await db.exec("alter function public.add_keiba_ticket(uuid,text,uuid[],integer) rename to old_test_rpc; create or replace function public.add_keiba_ticket(p_race uuid,p_type text,p_amount integer,p_entries uuid[]) returns uuid language sql security invoker as $$ select public.old_test_rpc(p_race,p_type,p_entries,p_amount) $$; grant execute on function public.add_keiba_ticket(uuid,text,integer,uuid[]) to authenticated;");await db.exec('set role authenticated');await rpc(db,'create_keiba_ticket_v2',create);});
  await db.close();console.log(`DATABASE: ${passed+1} checks passed (including seeded legacy data, repeat migration and original RPC preservation)`);
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/tests/database.mjs')) {
  try {await databaseTests();} catch(e){console.error('DATABASE FAILURE:',e.message,'\nDETAIL:',e.detail,'\nWHERE:',e.where,'\nPOSITION:',e.position);process.exit(1);}
}
