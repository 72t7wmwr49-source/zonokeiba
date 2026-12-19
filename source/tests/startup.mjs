// Execute the delivered HTML's real Supabase runtime with empty local storage.
// This verifies the inline-loader regression and initial login, not layout or sign-in.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {webcrypto} from 'node:crypto';
export async function startupTest(){
  const html=await readFile(new URL('../single-file/index.html',import.meta.url),'utf8'),scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]);assert.equal(scripts.length,3);
  const els=new Map(),events=[],timers=new Set(),intervals=new Set();
  const el=id=>{if(!els.has(id))els.set(id,{innerHTML:'',textContent:id==='app'?'記録を読み込み中…':'',dataset:{},querySelector:()=>null,querySelectorAll:()=>[],setAttribute(){},removeAttribute(){},replaceChildren(){},append(){}});return els.get(id);};
  let requests=0;const storage=new Map();
  const ctx=vm.createContext({URL,URLSearchParams,Headers,Request,Response,TextEncoder,TextDecoder,AbortController,crypto:webcrypto,console,navigator:{},location:{hash:'',href:'https://example.invalid/'},document:{baseURI:'https://example.invalid/',getElementById:el,querySelector:s=>el(s.slice(1)),querySelectorAll:()=>[],addEventListener(){}},localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},fetch:async()=>{requests++;throw Error('Unexpected startup request');},atob:s=>Buffer.from(s,'base64').toString('binary'),btoa:s=>Buffer.from(s,'binary').toString('base64'),setTimeout:(f,n)=>{const t=setTimeout(f,n);timers.add(t);return t;},clearTimeout:t=>{clearTimeout(t);timers.delete(t);},setInterval:(f,n)=>{const t=setInterval(f,n);intervals.add(t);return t;},clearInterval:t=>{clearInterval(t);intervals.delete(t);},addEventListener:(name,fn)=>events.push({name,fn})});ctx.window=ctx;ctx.self=ctx;
  try{for(const [i,s]of scripts.entries())new vm.Script(s+(i===2?'\nglobalThis.testClient=db;':''),{filename:'inline-'+i}).runInContext(ctx);await new Promise(r=>setTimeout(r,30));assert.match(el('app').innerHTML,/id="login"/);assert.equal(typeof el('login').onsubmit,'function');assert.equal(requests,0);await vm.runInContext('db.auth.stopAutoRefresh()',ctx);return 1;}
  finally{for(const t of timers)clearTimeout(t);for(const t of intervals)clearInterval(t);}
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/tests/startup.mjs')){await startupTest();console.log('INLINE STARTUP: real Supabase runtime and login passed');}
