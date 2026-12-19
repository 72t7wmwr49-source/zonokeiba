// Local, isolated headless browser. Never opens the user's profile or live accounts.
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import {receiptFixture} from './ticket-display.mjs';
const root=fileURLToPath(new URL('..',import.meta.url)),out=path.join(root,'test-results');await mkdir(out,{recursive:true});
const html=await readFile(path.join(root,'single-file/index.html'),'utf8'),end=html.lastIndexOf('</script>');
const testHtml=html.slice(0,end)+'\nglobalThis.ZONO_TEST={setData:d=>{raw=d;m=model(d);ready=true;session={user:{id:"local-test"}};render();}};\n'+html.slice(end);
let port;
const server=createServer(async(req,res)=>{try{
 const u=new URL(req.url,'http://localhost'),p=u.pathname;
 if(p==='/api/g1-feed'){res.setHeader('Content-Type','application/json');return res.end('{"local_test":true}');}
 if(p.startsWith('/icons/')){res.writeHead(404);return res.end();} // Older installs may lack optional icons.
 const full=path.resolve(root,'.'+(p==='/'?'/index.html':p));if(!full.startsWith(root+path.sep))throw Error('path');
 const content=p==='/'||p==='/index.html'?testHtml:await readFile(full);
 res.setHeader('Content-Type',({'.html':'text/html; charset=utf-8','.js':'text/javascript','.json':'application/json','.svg':'image/svg+xml'})[path.extname(full)]||'application/octet-stream');res.end(content);
}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));port=server.address().port;
const origin='http://127.0.0.1:'+port;
let browser;
try{
browser=await chromium.launch({headless:true,timeout:15000,executablePath:process.env.KEIBA_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,serviceWorkers:'allow'});
// All non-local traffic is blocked, including Supabase authentication.
await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));let checks=0;
const ok=async(name,fn)=>{await fn();checks++;console.log('PASS',name);};
async function open(hash){await page.evaluate(hash=>location.hash=hash,hash);await page.waitForFunction(()=>document.title.startsWith('ZONO KEIBA —'));await page.waitForTimeout(60);}
try{
 await page.goto(origin);await page.locator('#login').waitFor();await page.evaluate(d=>ZONO_TEST.setData(d),receiptFixture());
 await ok('ホーム・詳細・マイホースが320/390/768/1440pxで横にはみ出さない',async()=>{for(const width of [320,390,768,1440]){await page.setViewportSize({width,height:844});for(const hash of ['home','race/receipt-race','horse/h9']){await open(hash);assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'overflow '+width+' '+hash);assert.equal(await page.evaluate(()=>Math.round(document.querySelector('header').getBoundingClientRect().top)),0);}}});
 await ok('下にスクロールした詳細からホームへ戻ると、最上部とブランドが表示される',async()=>{await page.setViewportSize({width:390,height:844});await open('race/receipt-race');await page.evaluate(()=>window.scrollTo(0,600));assert.ok(await page.evaluate(()=>scrollY>0));await open('home');assert.equal(await page.evaluate(()=>scrollY),0);assert.ok(await page.locator('header .brand').isVisible());await page.screenshot({path:path.join(out,'v67-home-mobile.png'),fullPage:true});});
 await ok('マイホースはレース記録を残し、券種・買い目・購入額を表示しない',async()=>{await open('horse/h9');const section=page.locator('section').filter({has:page.getByRole('heading',{name:'レースの記録',exact:true})});assert.ok((await section.innerText()).includes('選んだレース'));assert.doesNotMatch(await section.innerText(),/ワイド|馬連|円/);await page.screenshot({path:path.join(out,'v67-horse-mobile.png'),fullPage:true});});
 await ok('欠けた任意アイコンがあってもPWAを更新し、API応答を保存しない',async()=>{await page.evaluate(()=>navigator.serviceWorker.ready);await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);await page.evaluate(()=>fetch('/api/g1-feed'));const urls=await page.evaluate(async()=>{const cache=await caches.open('zono-shell-v68-20261220');return (await cache.keys()).map(r=>r.url);});assert.ok(urls.some(u=>u.endsWith('/index.html')));assert.ok(!urls.some(u=>u.includes('/api/')||u.includes('supabase')));assert.ok(urls.every(u=>new URL(u).origin===origin));});
 await ok('単一HTMLのPWAがオフラインでもログイン画面まで開く',async()=>{await context.setOffline(true);await page.reload();await page.locator('#login').waitFor();assert.equal(await page.evaluate(()=>scrollY),0);assert.deepEqual(errors,[]);});
 console.log('LOCAL PWA:',checks,'checks passed; real iOS safe-area not emulated');
}finally{await browser.close();}
}finally{if(browser?.isConnected())await browser.close();await new Promise(resolve=>server.close(resolve));}
