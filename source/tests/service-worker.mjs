import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import assert from 'node:assert/strict';
export async function serviceWorkerTests(){
 const origin='https://local.example.invalid',events={},stores=new Map([['zono-shell-v6-20261215',new Map()],['unrelated-cache',new Map()]]),requests=[];let offline=false;
 const key=req=>typeof req==='string'?new URL(req,origin).href:req.url;
 class LocalRequest extends Request{constructor(url,options){super(new URL(url,origin+'/'),options);}}
 const fakeFetch=async request=>{const url=key(request);requests.push(url);if(offline)throw Error('offline');if(url.includes('/icons/'))return new Response('',{status:404});return new Response(url.endsWith('.json')?'{}':'<html>public shell</html>');};
 const caches={async open(name){if(!stores.has(name))stores.set(name,new Map());const store=stores.get(name);return {async add(req){const res=await fakeFetch(req);if(!res.ok)throw Error('404');store.set(key(req),res);},async put(req,res){store.set(key(req),res);}};},async keys(){return [...stores.keys()];},async delete(name){return stores.delete(name);},async match(req){for(const store of stores.values())if(store.has(key(req)))return store.get(key(req)).clone();}};
 let skip=0,claimed=0;const self={registration:{scope:origin+'/'},location:{origin},addEventListener:(name,fn)=>events[name]=fn,async skipWaiting(){skip++;},clients:{async claim(){claimed++;}}};
 const ctx=vm.createContext({self,caches,fetch:fakeFetch,Request:LocalRequest,URL,Promise,Set,Error});new vm.Script(await readFile(new URL('../sw.js',import.meta.url),'utf8')).runInContext(ctx);
 const fire=async(name,request)=>{let result,waiting;events[name]({request,waitUntil:p=>waiting=p,respondWith:p=>result=p});if(waiting)await waiting;return result?await result:undefined;};
 let checks=0;const ok=async(name,fn)=>{await fn();checks++;console.log('PASS',name);};
 await ok('単一HTMLを必須にし、欠けたアイコンで更新を失敗させない',async()=>{await fire('install');assert.equal(skip,1);assert.ok(requests.some(u=>u.endsWith('/index.html')));assert.ok(!requests.some(u=>u.endsWith('/app.js')||u.endsWith('/vendor/supabase.js')));});
 await ok('アプリの古い公開シェルだけを片付け、他のキャッシュを残す',async()=>{await fire('activate');assert.equal(claimed,1);assert.ok(stores.has('unrelated-cache'));assert.ok(!stores.has('zono-shell-v6-20261215'));});
 await ok('API・認証・外部サイト・POST・任意クエリはキャッシュ対象外',async()=>{for(const [url,method]of [[origin+'/api/g1-feed','GET'],['https://project.supabase.co/rest/v1/races','GET'],[origin+'/index.html?token=private','GET'],[origin+'/index.html','POST']]){assert.equal(await fire('fetch',new LocalRequest(url,{method})),undefined);}assert.ok(![...stores.values()].some(store=>[...store.keys()].some(u=>u.includes('/api/')||u.includes('supabase')||u.includes('token='))));});
 await ok('公開シェルはネットワークの最新版を取得し、オフラインでは保存分を使う',async()=>{const req=new LocalRequest(origin+'/index.html');assert.ok((await fire('fetch',req)).ok);offline=true;assert.match(await (await fire('fetch',req)).text(),/public shell/);});
 await ok('ルートの保存分がなくてもナビゲーションに単一HTMLを返す',async()=>{for(const store of stores.values())store.delete(origin+'/');const req={url:origin+'/',method:'GET',mode:'navigate'};assert.match(await (await fire('fetch',req)).text(),/public shell/);});
 console.log('SERVICE WORKER:',checks,'checks passed (browser API doubles)');return checks;
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/tests/service-worker.mjs'))await serviceWorkerTests();
