import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {database,rpc} from './database.mjs';
import {OWNER} from './schema.mjs';

const root=path.resolve(fileURLToPath(new URL('..',import.meta.url))),results=path.join(root,'test-results');
await mkdir(results,{recursive:true});
const db=await database();await db.exec('reset role');await db.exec(await readFile(path.join(root,'migration.sql'),'utf8'));await db.exec('set role authenticated');const failures=[];let checks=0;
const server=createServer(async(req,res)=>{
  const p=new URL(req.url,'http://localhost').pathname;
  try{const full=path.resolve(root,'.'+(p==='/'?'/index.html':p));if(!full.startsWith(root+path.sep))throw Error('path');const bytes=await readFile(full);res.writeHead(200,{'Content-Type':({'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.svg':'image/svg+xml'})[path.extname(full)]||'text/plain'});res.end(bytes);}catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true,executablePath:process.env.KEIBA_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,deviceScaleFactor:1,serviceWorkers:'block'});
const page=await context.newPage();
page.on('pageerror',e=>failures.push(e.message));
const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt=`${encode({alg:'HS256',typ:'JWT'})}.${encode({sub:OWNER,role:'authenticated',exp:Math.floor(Date.now()/1000)+7200})}.test`;
const user={id:OWNER,email:'test@example.invalid',aud:'authenticated',role:'authenticated',created_at:new Date().toISOString()};
let failNextRead=false,reads=[];
await context.route('https://vebsmhhhwfmqojagssoy.supabase.co/**',async route=>{
  const req=route.request(),url=new URL(req.url());const headers={'access-control-allow-origin':'*','access-control-allow-headers':'*','content-type':'application/json'};
  const respond=(status,data)=>route.fulfill({status,headers,body:status===204?'':JSON.stringify(data)});
  if(req.method()==='OPTIONS')return respond(204,null);
  if(url.pathname.includes('/auth/v1/token'))return respond(200,{access_token:jwt,refresh_token:'local-test-refresh',expires_in:7200,expires_at:Math.floor(Date.now()/1000)+7200,token_type:'bearer',user});
  if(url.pathname.includes('/auth/v1/logout'))return respond(204,null);
  if(url.pathname.includes('/auth/v1/user'))return respond(200,user);
  try{
    if(req.method()==='GET'&&failNextRead){failNextRead=false;return respond(503,{message:'local test failure'});}
    const parts=url.pathname.split('/').filter(Boolean);let rows=[];
    if(parts[2]==='rpc') {
      const name=parts[3];if(!/^[a-z_0-9]+$/.test(name))throw Error('bad rpc');const body=req.postDataJSON();for(const k of ['p_top','p_selected','p_images','p_combinations',...(name==='import_keiba_roster_v4'||name==='import_keiba_roster_v5'||name==='save_keiba_results_v2'?['p_entries']:[])])if(Array.isArray(body[k]))body[k]=JSON.stringify(body[k]);
      rows=(await rpc(db,name,body)).rows.map(r=>r.value);return respond(200,rows[0]);
    }
    const table=parts[2];if(!['app_owner','horses','races','race_entries','predictions','tickets','ticket_combinations','ticket_horses'].includes(table))throw Error('bad table');
    const selected=url.searchParams.get('select')||'*';if(!/^\*|[a-z_,]+$/.test(selected))throw Error('bad select');
    const args=[],conditions=[];
    for(const [key,value] of url.searchParams)if(!['select','order','offset','limit'].includes(key)){if(!/^[a-z_]+$/.test(key)||!value.startsWith('eq.'))throw Error('bad filter');args.push(value.slice(3));conditions.push(`${key}=$${args.length}`);}
    const where=conditions.length?' where '+conditions.join(' and '):'';
    if(req.method()==='GET'){
      const order=(url.searchParams.get('order')||'').split(',').filter(Boolean).map(x=>{const [col,dir]=x.split('.');if(!/^[a-z_]+$/.test(col))throw Error('bad order');return col+(dir==='desc'?' desc':' asc');}).join(',');
      const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||1000);reads.push({table,offset,limit});
      rows=(await db.query(`select ${selected} from ${table}${where}${order?' order by '+order:''} limit ${limit} offset ${offset}`,args)).rows;
    }else{
      const payload=req.postDataJSON(),keys=Object.keys(payload);if(!keys.every(k=>/^[a-z_]+$/.test(k)))throw Error('bad fields');
      if(req.method()==='POST')rows=(await db.query(`insert into ${table}(${keys.join(',')}) values(${keys.map((_,i)=>'$'+(i+1)).join(',')}) returning ${selected}`,Object.values(payload))).rows;
      if(req.method()==='PATCH')rows=(await db.query(`update ${table} set ${keys.map((k,i)=>`${k}=$${args.length+i+1}`).join(',')}${where} returning ${selected}`,[...args,...Object.values(payload)])).rows;
    }
    rows=rows.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v instanceof Date?v.toISOString().slice(0,k==='race_date'||k==='birth_date'?10:24):v])));
    return respond(200,req.headers()['accept']?.includes('vnd.pgrst.object')?rows[0]:rows);
  }catch(e){return respond(400,{message:e.message,code:e.code||'TEST'});}
});
async function check(name,fn){await fn();checks++;console.log('PASS',name);}
async function saved(action){await action();await page.waitForFunction(()=>document.querySelector('#notice').textContent.includes('しました')||document.querySelector('#notice').className==='error');const msg=await page.locator('#notice').textContent();assert.ok(!(await page.locator('#notice').getAttribute('class')).includes('error'),msg);}
async function openHash(hash){await page.evaluate(h=>location.hash=h,hash);await page.waitForTimeout(80);}
try{
  await page.goto(origin);await page.locator('#login').waitFor();
  await check('ログイン・空状態・5項目ナビ',async()=>{await page.getByLabel('メールアドレス').fill('test@example.invalid');await page.getByLabel('パスワード').fill('local-test-password');await page.locator('#login button').click();await page.locator('#nav a').first().waitFor();assert.equal(await page.locator('#nav a').count(),5);assert.ok((await page.locator('#app').textContent()).includes('馬券を登録すると'));});
  await openHash('register');const raceform=page.locator('[data-form=race]');
  await check('レース新規登録から詳細へ遷移',()=>saved(async()=>{await raceform.locator('[name=race_date]').fill('2026-11-22');await raceform.locator('[name=race_number]').fill('11');await raceform.locator('[name=name]').fill('UI検証レース');await raceform.locator('button').click();}));
  const race=(await db.query('select * from races')).rows[0];
  await check('出走馬・予想印の新規登録',async()=>{for(const [number,name]of [[1,'UI検証馬A'],[2,'UI検証馬B'],[3,'UI検証馬C']]){const details=page.locator('details').filter({has:page.locator('[data-form=entry]')}).last();await details.locator('summary').click();const form=details.locator('form');await form.locator('[name=name]').fill(name);await form.locator('[name=horse_number]').fill(String(number));await form.locator('[name=mark]').selectOption(number===1?'◎':'○');await form.locator('[name=jockey]').fill('UI検証騎手');await saved(()=>form.locator('button').click());}});
  await check('馬券登録を既存RPC経由で保存',async()=>{const details=page.locator('details').filter({has:page.locator('[data-form=ticket]')}).last();await details.locator('summary').click();const form=details.locator('form');await form.locator('[name=ticket_type]').selectOption('馬連');await form.locator('[name=groups]').fill('1,2');await form.locator('[name=amount]').fill('200');await saved(()=>form.locator('button.primary').click());assert.equal((await db.query('select count(*) n from ticket_horses')).rows[0].n,2);});
  await check('結果・払戻金の一括確定とホームの集計',async()=>{const form=page.locator('[data-form=results]'),entries=(await db.query('select * from race_entries order by horse_number')).rows,c=(await db.query('select * from ticket_combinations')).rows[0];for(const rank of [1,2,3])await form.locator('[name=top-'+rank+']').fill(String(rank));await form.locator('[name=record_money]').check();await form.locator(`[name="payout-${c.id}"]`).fill('600');await form.locator('[name=finalized]').check();await saved(()=>form.locator('button').click());await openHash('home');assert.ok((await page.locator('.lead').allTextContents()).some(x=>x.includes('¥400')));await page.screenshot({path:path.join(results,'home-mobile.png'),fullPage:true});});
  await check('馬別プロフィール・予想履歴・編集・文字列の安全な表示',async()=>{const h=(await db.query('select * from horses order by name')).rows[0];await openHash('horse/'+h.id);assert.ok((await page.locator('#app').textContent()).includes('100.0%'));await page.getByText('プロフィールを編集',{exact:true}).click();const form=page.locator('[data-form=horse]');await form.locator('[name=sire]').fill('<script>window.bad=1</script>');await saved(()=>form.locator('button').click());assert.equal(await page.evaluate(()=>window.bad),undefined);assert.ok((await page.locator('#app').textContent()).includes('<script>window.bad=1</script>'));});
  await check('検索・期間別ランキング・履歴絞り込み',async()=>{await openHash('search?q=UI検証');assert.equal(await page.locator('a[href^="#horse/"]').count(),3);await openHash('ranking?kind=horse&metric=rate&minimum=1&period=2026-11');assert.ok((await page.locator('#app').textContent()).includes('100.0%'));await openHash('races?venue=京都');assert.equal(await page.locator('a[href^="#race/"]').count(),0);});
  await check('買い目編集・取消・復元で元データを保持',async()=>{await openHash('race/'+race.id);await page.getByText('買い目・金額を編集',{exact:true}).click();const form=page.locator('[data-form=ticket]').first();await form.locator('[name=amount]').fill('300');await saved(()=>form.locator('button').click());assert.equal((await db.query('select count(*) n from ticket_combinations')).rows[0].n,2);await page.getByText('買い目・金額を編集',{exact:true}).click();await page.locator('[data-archive=combination]').click();await saved(()=>page.locator('#confirm-dialog .danger').click());await page.locator('summary').filter({hasText:'取消済みの出走馬・買い目'}).click();await saved(()=>page.locator('[data-restore=combination]').last().click());assert.equal((await db.query('select count(*) n from ticket_combinations where deleted_at is null')).rows[0].n,1);});
  await check('レース編集・取消・復元・再読み込み後の保持',async()=>{await page.getByText('レース情報を編集',{exact:true}).click();const form=page.locator('[data-form=race]');await form.locator('summary').click();await form.locator('[name=weather]').fill('晴');await saved(()=>form.locator('button').click());await page.getByText('レースの取消',{exact:true}).click();await page.locator('[data-archive=race]').click();await saved(()=>page.locator('#confirm-dialog .danger').click());await page.locator('summary').filter({hasText:'取消済みレース'}).click();await saved(()=>page.locator('[data-restore=race]').click());await page.reload();await page.locator('a[href^="#race/"]').first().waitFor();assert.ok((await page.locator('#app').textContent()).includes('UI検証レース'));});
  await check('1000件超のデータをページ分割して読み込む',async()=>{await db.exec("insert into horses(name) select 'ページング検証'||n from generate_series(1,1101) n;");reads=[];await saved(()=>page.locator('[data-action=reload]').click());assert.ok(reads.some(r=>r.table==='horses'&&r.offset===1000));await openHash('search?q=ページング検証1101');assert.ok((await page.locator('#app').textContent()).includes('ページング検証1101'));});
  await check('通信エラーは表示、保存前の画面と記録を保持',async()=>{failNextRead=true;await page.locator('[data-action=reload]').click();await page.waitForFunction(()=>document.querySelector('#notice').className==='error');assert.ok((await page.locator('#app').textContent()).includes('ページング検証1101'));});
  await check('モバイルとPCのレイアウト',async()=>{for(const width of [390,1440]){await page.setViewportSize({width,height:900});await openHash('home');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:path.join(results,width===390?'home-mobile.png':'home-desktop.png'),fullPage:true});}await page.setViewportSize({width:390,height:844});await openHash('race/'+race.id);await page.screenshot({path:path.join(results,'race-mobile.png'),fullPage:true});});
  await check('ログアウトで個人情報を画面から破棄',async()=>{await page.locator('[data-action=logout]').click();await page.locator('#login').waitFor();assert.ok(!(await page.locator('#app').textContent()).includes('UI検証'));assert.equal(await page.locator('#nav').getAttribute('hidden'),'');});
  await check('PWAシェルのインストールとオフライン再読み込み、APIはキャッシュしない',async()=>{const shell=await browser.newContext({serviceWorkers:'allow'});await shell.route('https://vebsmhhhwfmqojagssoy.supabase.co/**',r=>r.abort());const p=await shell.newPage();await p.goto(origin);await p.locator('#login').waitFor();await p.evaluate(()=>navigator.serviceWorker.ready);const urls=await p.evaluate(async()=>{const c=await caches.open('zono-shell-v6-20261215');return (await c.keys()).map(r=>r.url);});assert.ok(urls.some(u=>u.endsWith('/icons/icon-512.png')));assert.ok(urls.some(u=>u.endsWith('/vendor/supabase.js')));assert.ok(urls.every(u=>new URL(u).origin===origin));await shell.setOffline(true);await p.reload();await p.locator('#login').waitFor();await shell.close();});
  assert.deepEqual(failures,[]);console.log(`BROWSER: ${checks} checks passed; no page errors; production requests intercepted`);
}catch(e){console.error('BROWSER FAILURE:',e.message);console.error(await page.locator('#notice').textContent({timeout:1000}).catch(()=>''));await page.screenshot({path:path.join(results,'failure.png'),fullPage:true});process.exitCode=1;}
finally{await browser.close();await new Promise(resolve=>server.close(resolve));await db.close();}
