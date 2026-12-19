import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import vm from 'node:vm';
export async function buildSingle(){
  const root=fileURLToPath(new URL('..',import.meta.url)),read=name=>readFile(path.join(root,name),'utf8');
  let html=await read('index.html'),vendor=await read('vendor/supabase.js');
  const marker=vendor.indexOf('Automatic publicPath is not supported in this browser'),start=vendor.lastIndexOf('(()=>{var e;',marker),end=vendor.indexOf('})()',marker)+4;
  if(marker<0||start<0||end<=marker)throw Error('Supabase runtime differs; review the inline publicPath patch');
  vendor=vendor.slice(0,start)+'(()=>{o.p=new URL(".",document.baseURI).href})()'+vendor.slice(end);
  const guard=`(function(){function show(text){var main=document.getElementById('app');if(!main||main.textContent.trim()!=='記録を読み込み中…')return;main.replaceChildren();var title=document.createElement('h1');title.textContent='起動できませんでした';var p=document.createElement('p');p.textContent=text;var b=document.createElement('button');b.textContent='再読み込み';b.onclick=function(){location.reload()};main.append(title,p,b);}window.addEventListener('error',function(e){show(e.message||'起動処理でエラーが発生しました。')});window.addEventListener('unhandledrejection',function(e){show(String(e.reason&&e.reason.message||e.reason||'起動処理でエラーが発生しました。'))});setTimeout(function(){show('通信に時間がかかっています。接続を確認して再読み込みしてください。')},20000)})();`;
  const modules=['config','horse-info','core','roster-core','result-core','ticket-core','ocr-engine','url-core','roster-ui','race-url-ui','app'];let code='';
  for(const name of modules)code+=(await read(name+'.js')).replace(/^import .*;\r?\n/gm,'').replace(/\bexport /g,'')+'\n';
  new vm.Script(code);new vm.Script(vendor);
  const css=await read('styles.css'),license=await read('vendor/LICENSE.supabase.txt'),apple=(await readFile(path.join(root,'icons/apple-touch-icon.png'))).toString('base64');
  html=html.replace('<link rel="stylesheet" href="styles.css">',()=>'<style>\n'+css+'\n</style>').replace('href="icons/apple-touch-icon.png"',()=> 'href="data:image/png;base64,'+apple+'"').replace('<script src="vendor/supabase.js"></script>',()=>'<script>'+guard+'</script>\n<!-- Supabase JS MIT license\n'+license+'\n-->\n<script>'+vendor+'</script>').replace('<script type="module" src="app.js"></script>',()=>'<script type="module">\n'+code.replace(/<\/script/gi,'<\\/script')+'\n</script>');
  await mkdir(path.join(root,'single-file'),{recursive:true});await writeFile(path.join(root,'single-file/index.html'),html);return html;
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/scripts/build-single.mjs'))buildSingle().then(html=>console.log('Built single-file/index.html:',Buffer.byteLength(html),'bytes'));
