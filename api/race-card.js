// Self-contained Vercel Node function. No service-role key or npm install required.
const SUPABASE_URL='https://vebsmhhhwfmqojagssoy.supabase.co';
const SUPABASE_KEY='sb_publishable_26CaCs45wWoLS7knNu3RfQ_bvC3uhDV';
const VENUES=['札幌','函館','福島','新潟','東京','中山','中京','京都','阪神','小倉'];
const MAX_BYTES=2*1024*1024;
// Request the desktop HTML layout used by the parser.
const SOURCE_USER_AGENT='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36';
class ImportError extends Error {constructor(message,status=422,code='SOURCE'){super(message);this.status=status;this.code=code;}}
function normalizeRaceUrl(value){
  if(typeof value!=='string'||value.length>1500)throw new ImportError('出馬表のURLを入力してください',400,'URL');
  let u;try{u=new URL(value.trim());}catch{throw new ImportError('出馬表のURLを確認してください',400,'URL');}
  if(u.protocol!=='https:'||u.username||u.password||u.port)throw new ImportError('HTTPSのJRA・netkeibaのURLを指定してください',400,'URL');
  if(['race.netkeiba.com','race.sp.netkeiba.com'].includes(u.hostname)){
    const id=u.searchParams.get('race_id');
    if(!/^\d{12}$/.test(id||'')||Number(id.slice(4,6))<1||Number(id.slice(4,6))>10||Number(id.slice(10))<1||Number(id.slice(10))>12)throw new ImportError('JRAのレースIDを含む出馬表URLを指定してください',400,'URL');
    if(u.hostname==='race.netkeiba.com'&&!/^\/race\/(?:shutuba|shutuba_past|result)\.html$/.test(u.pathname))throw new ImportError('netkeibaの出馬表ページを指定してください',400,'URL');
    if(u.hostname==='race.sp.netkeiba.com'&&(u.pathname!=='/'||!['shutuba','race_result'].includes(u.searchParams.get('pid'))))throw new ImportError('netkeibaの出馬表ページを指定してください',400,'URL');
    return {provider:'netkeiba',url:'https://race.netkeiba.com/race/shutuba.html?race_id='+id,raceId:id};
  }
  if(['www.jra.go.jp','jra.go.jp','www.jra.jp','jra.jp'].includes(u.hostname)){
    if(/^\/keiba\/g1\/[a-z0-9_-]+(?:\/syutsuba)?\.html$/.test(u.pathname))return {provider:'jra',url:u.origin+u.pathname};
    if(/^\/JRADB\/access[DS]\.html$/.test(u.pathname)){
      const cname=u.searchParams.get('CNAME');if(!/^[a-zA-Z0-9]{16,80}\/[a-zA-Z0-9]{2}$/.test(cname||''))throw new ImportError('JRAの出馬表URLを確認してください',400,'URL');
      return {provider:'jra',url:u.origin+u.pathname+'?CNAME='+cname};
    }
    if(/^\/datafile\/seiseki\/g1\/[a-z0-9_-]+\/result\/[a-z0-9_-]+\d{4}\.html$/.test(u.pathname))return {provider:'jra',url:u.origin+u.pathname};
    if(/^\/datafile\/seiseki\/replay\/20\d{2}\/\d{3}\.html$/.test(u.pathname))return {provider:'jra',url:u.origin+u.pathname};
  }
  throw new ImportError('JRAの出馬表・GⅠ成績ページ、またはnetkeibaの出馬表URLを指定してください',400,'URL');
}
function decodeEntity(s){return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi,(all,x)=>{if(x[0]==='#'){const n=x[1]?.toLowerCase()==='x'?parseInt(x.slice(2),16):Number(x.slice(1));return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';}return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '}[x.toLowerCase()]??all;});}
function text(html){return decodeEntity(String(html).replace(/<!--[\s\S]*?-->/g,'').replace(/<[^>]*>/g,' ')).normalize('NFKC').replace(/\s+/g,' ').trim();}
function attr(raw,name){const re=new RegExp('(?:^|\\s)'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))','i'),m=String(raw).match(re);return m?decodeEntity(m[1]??m[2]??m[3]):'';}
function classHtml(input,name){
  const html=String(input||'');
  for(const match of html.matchAll(/<([a-z][\w:-]*)\b([^>]*)>/gi)){
    if(!attr(match[2],'class').split(/\s+/).includes(name))continue;
    const start=match.index+match[0].length,tags=new RegExp('<(/?)'+match[1]+'\\b[^>]*>','gi');tags.lastIndex=start;let depth=1,next;
    while((next=tags.exec(html))){if(next[1])depth--;else if(!/\/\s*>$/.test(next[0]))depth++;if(depth===0)return html.slice(start,next.index);}
  }
  return null;
}
function cells(row){return [...row.matchAll(/<(td|th)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi)].map(m=>({tag:m[1].toLowerCase(),attrs:m[2],html:m[3],classes:attr(m[2],'class').split(/\s+/)}));}
function has(c,pattern){return c?.classes.some(k=>pattern.test(k));}
function gate(cell){const alt=attr(cell?.html.match(/<img\b([^>]*)>/i)?.[1]||'','alt'),s=text(cell?.html||'');return Number(s.match(/^[1-8]$/)?.[0]||alt.match(/枠\s*([1-8])/)?.[1]||0)||null;}
function sexAge(s){const m=text(s).match(/^(牡|牝|セ|セン|せん|騙|騸)\s*(\d{1,2})(?:\s*\/.*)?$/);return m?{sex:['牡','牝'].includes(m[1])?m[1]:'セ',age:Number(m[2])}:{sex:null,age:null};}
function marketNumber(html,kind){
  const value=text(html||'').replace(/[()（）]/g,'').replace(/(?:番)?人気|倍/g,'').trim();
  if(kind==='popularity')return /^\d{1,2}$/.test(value)&&Number(value)>=1&&Number(value)<=18?Number(value):null;
  return /^\d{1,6}(?:\.\d{1,3})?$/.test(value)&&Number(value)>=1&&Number(value)<=999999.9?Number(value):null;
}
function marketInfo(cs,horse,provider){
  if(provider==='jra'){
    const block=classHtml(horse.html,'odds'),odds=block===null?cs.find(c=>has(c,/^odds$/))?.html:classHtml(block,'num');
    return {odds:marketNumber(odds,'odds'),popularity:marketNumber(block===null?cs.find(c=>has(c,/^pop$/))?.html:classHtml(block,'pop_rank'),'popularity')};
  }
  const odds=cs.find(c=>has(c,/^Odds$/)||(has(c,/^Popular$/)&&has(c,/^Txt_R$/)&&!has(c,/^Popular_Ninki$/))),rank=cs.find(c=>has(c,/^Popular_Ninki$/))||cs.find(c=>has(c,/^Popular$/)&&!has(c,/^Txt_R$/)&&!has(c,/^Odds$/));
  return {odds:marketNumber(odds?.html,'odds'),popularity:marketNumber(rank?.html,'popularity')};
}
function linkText(html){const m=String(html).match(/<a\b[^>]*>([\s\S]*?)<\/a>/i);return text(m?m[1]:html).replace(/\s/g,'');}
function expectedGate(n,total){if(total<=8)return n;const base=Math.floor(total/8),extra=total%8;let end=0;for(let g=1;g<=8;g++){end+=base+(g>8-extra?1:0);if(n<=end)return g;}return null;}
function jraMetadataHeader(html,spec){
  const caption=html.match(/<caption\b[^>]*>([\s\S]*?)<\/caption>/i)?.[1]||'';
  if(spec.provider!=='jra'||/20\d{2}年/.test(text(caption)))return caption;
  if(/\/JRADB\/access[DS]\.html$/.test(new URL(spec.url).pathname))return (classHtml(html,'date_line')||'')+(classHtml(html,'race_title')||'');
  return caption;
}
function jraCardLink(html,pageUrl){
  const origin=new URL(pageUrl).origin;
  for(const a of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)){
    if(!/出馬表/.test(text(a[2])))continue;
    try{const u=new URL(attr(a[1],'href'),pageUrl);if(u.origin!==origin||u.hash||!(/^\/JRADB\/accessD\.html$/.test(u.pathname)||/^\/keiba\/g1\/[a-z0-9_-]+\/syutsuba\.html$/.test(u.pathname)))continue;return normalizeRaceUrl(u.href);}catch{}
  }
  return null;
}
async function resolveJraCardUrl(spec,fetchImpl,signal){
  const u=new URL(spec.url),home=/^\/keiba\/g1\/[a-z0-9_-]+\.html$/.test(u.pathname),fixed=/^\/keiba\/g1\/[a-z0-9_-]+\/syutsuba\.html$/.test(u.pathname);
  if(spec.provider!=='jra'||!home&&!fixed)return spec;
  const page=u.origin+(home?u.pathname:u.pathname.replace('/syutsuba.html','.html'));
  try{const link=jraCardLink(await publicHtml(page,fetchImpl,signal),page);if(link)return link;}catch(e){if(home)throw e;}
  if(home)throw new ImportError('公式レースページに出馬表がまだ掲載されていません',422,'UNPUBLISHED');
  return spec;
}
function sourceInfo(html,spec){
  const title=text(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1]||''),caption=jraMetadataHeader(html,spec);
  const info=text(spec.provider==='jra'?caption:title),date=info.match(/(20\d{2})年\s*(\d{1,2})月\s*(\d{1,2})日/),afterDate=date?info.slice(date.index+date[0].length):'',venue=afterDate.match(new RegExp('('+VENUES.join('|')+')'))?.[1];
  let raceNumber=Number(info.match(/(?:^|\s)(\d{1,2})\s*R(?:\s|$)/i)?.[1]||0);
  if(spec.provider==='netkeiba'){
    raceNumber=Number(afterDate.match(new RegExp('(?:'+VENUES.join('|')+')\\s*(\\d{1,2})\\s*R','i'))?.[1]||0);
    if(raceNumber!==Number(spec.raceId.slice(10)))throw new ImportError('取得元のレースIDとレース番号が一致しません');
  }
  else {const images=[...caption.matchAll(/<img\b([^>]*)>/gi)];for(const m of images){const n=attr(m[1],'alt').match(/^(\d{1,2})レース$/);if(n)raceNumber=Number(n[1]);}if(!raceNumber)raceNumber=Number(info.match(/(?:^|\s)(\d{1,2})レース(?:\s|$)/)?.[1]||0);}
  if(!date||!venue||raceNumber<1||raceNumber>12)throw new ImportError('日付・会場・レース番号を確認できませんでした。出馬表ページのURLか確認してください');
  const raceDate=date[1]+'-'+date[2].padStart(2,'0')+'-'+date[3].padStart(2,'0'),check=new Date(raceDate+'T00:00:00Z');
  if(!Number.isFinite(check.getTime())||check.toISOString().slice(0,10)!==raceDate)throw new ImportError('取得元の日付を確認できませんでした');
  if(spec.raceId&&(spec.raceId.slice(0,4)!==date[1]||VENUES[Number(spec.raceId.slice(4,6))-1]!==venue))throw new ImportError('取得元のレースIDと日付・会場が一致しません');
  const header=spec.provider==='jra'?caption:classHtml(html,'RaceData01')||'';
  const details=text(header),course=spec.provider==='jra'?details.match(/コース\s*[:：]\s*([\d,]+)\s*メートル\s*\((芝|ダート|障害)/):details.match(/(芝|ダート|ダ|障)\s*([\d,]+)\s*m/i);
  const rawSurface=course?.[spec.provider==='jra'?2:1],surface=rawSurface==='ダ'?'ダート':rawSurface==='障'?'障害':rawSurface||null,distance=course?Number(course[spec.provider==='jra'?1:2].replaceAll(',','')):null;
  const name=text(classHtml(spec.provider==='jra'?caption:html,spec.provider==='jra'?'race_name':'RaceName')||'')|| (spec.provider==='netkeiba'?title.split(/\s*出馬表\s*\|/)[0].replace(/\s*\(G[123]\)\s*$/i,''):null);
  const weather=spec.provider==='jra'?details.match(/天候\s*[:：]?\s*(晴|曇|小雨|雨|小雪|雪)/)?.[1]:attr(header.match(/<[^>]*class=["'][^"']*\bIcon_Weather\b[^>]*>/)?.[0]||'','title')||attr(header.match(/<[^>]*class=["'][^"']*\bIcon_Weather\b[^>]*>/)?.[0]||'','aria-label');
  const condition=(spec.provider==='jra'?details.match(/(?:芝|ダート|障害)\s*[:：]?\s*(良|稍重|重|不良)/)?.[1]:details.match(/(?:^|\s)(良|稍重|重|不良)(?:\s|$)/)?.[1])||null;
  const gradeHtml=spec.provider==='jra'?caption:classHtml(html,'RaceName')||'',grade=gradeHtml.match(/icon_grade_g([123])\.png|Icon_GradeType([123])\b/i)||title.match(/\(G([123])\)/i),g=grade?.[1]||grade?.[2];
  const meeting=afterDate.match(new RegExp('(\\d{1,2})回'+venue+'(\\d{1,2})日'));
  const netkeiba_race_id=meeting?date[1]+String(VENUES.indexOf(venue)+1).padStart(2,'0')+meeting[1].padStart(2,'0')+meeting[2].padStart(2,'0')+String(raceNumber).padStart(2,'0'):spec.raceId||null;
  const cname=new URL(spec.url).searchParams.get('CNAME')?.match(/^pw01[ds]de\d{2}(\d{2})(20\d{2})(\d{2})(\d{2})(\d{2})(20\d{6})\/[a-zA-Z0-9]{2}$/);
  if(cname&&(netkeiba_race_id!==cname[2]+cname[1]+cname[3]+cname[4]+cname[5]||raceDate.replaceAll('-','')!==cname[6]))throw new ImportError('出馬表URLと日付・会場・レース番号が一致しません');
  return {provider:spec.provider,url:spec.url,title:title.slice(0,240),race_date:raceDate,venue,race_number:raceNumber,name:name?.slice(0,120)||null,surface,distance,weather:weather||null,track_condition:condition,grade:g?['GⅠ','GⅡ','GⅢ'][Number(g)-1]:null,netkeiba_race_id};
}
function parseRaceCardHtml(input,spec){
  const html=String(input).replace(/<!--[\s\S]*?-->/g,'').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'');
  if(/パラメータエラー|アクセスが集中|アクセス制限|captcha|Access Denied/i.test(text(html).slice(0,2000)))throw new ImportError('取得元が出馬表を返しませんでした。URLを確認し、時間を置いてお試しください',502,'UPSTREAM');
  const source=sourceInfo(html,spec),rows=[];
  for(const match of html.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr\s*>/gi)){
    const cs=cells(match[2]);if(!cs.length||cs[0].tag==='th')continue;let number,horse,rider,frame,age;
    if(spec.provider==='netkeiba'){
      if(!/\bHorseList\b/.test(attr(match[1],'class')))continue;
      number=cs.find(c=>has(c,/^Umaban\d*$/));frame=cs.find(c=>has(c,/^Waku\d*$/));horse=cs.find(c=>has(c,/^HorseInfo$/));rider=cs.find(c=>has(c,/^Jockey$/));age=cs.find(c=>has(c,/^Barei$/));
    }else{
      number=cs.find(c=>has(c,/^num$/));frame=cs.find(c=>has(c,/^waku$/));horse=cs.find(c=>has(c,/^horse$/));rider=cs.find(c=>has(c,/^jockey$/));age=cs.find(c=>has(c,/^age$/));
    }
    if(!number||!horse)continue;
    const horseHtml=spec.provider==='jra'?(classHtml(horse.html,'name')??horse.html):horse.html,riderHtml=spec.provider==='jra'?(classHtml(rider?.html,'jockey')??rider?.html):rider?.html;
    const n=Number(text(number.html)),name=linkText(horseHtml),jockey=linkText(riderHtml||'').replace(/^[▲△☆◇★]+/,'');
    if(!Number.isInteger(n)||n<1||n>18||!name||name.length>40||/[<>]/.test(name)||!/[\p{L}]/u.test(name))throw new ImportError('馬番・馬名を確認できませんでした。枠順が未発表か、ページ形式が変わった可能性があります');
    if(jockey.length>40||jockey&&(!/[\p{L}]/u.test(jockey)||/^\d/.test(jockey)||/[<>]/.test(jockey)))throw new ImportError('騎手の列を確認できませんでした');
    const info=sexAge(age?.html||(spec.provider==='jra'?classHtml(rider?.html,'age'):'')||'');if(info.age!==null&&(info.age<0||info.age>40))throw new ImportError('年齢を確認できませんでした');
    rows.push({horse_number:n,gate_number:gate(frame),name,jockey:jockey||null,sex:info.sex,age:info.age,...marketInfo(cs,horse,spec.provider)});
  }
  rows.sort((a,b)=>a.horse_number-b.horse_number);
  if(!rows.length||rows.length>18||rows.some((r,i)=>r.horse_number!==i+1))throw new ImportError('全頭の馬番を確認できませんでした。出馬表が公開済みか、別のレースのURLでないか確認してください');
  if(rows.every(r=>r.gate_number)&&rows.some(r=>r.gate_number!==expectedGate(r.horse_number,rows.length)))throw new ImportError('枠順と頭数が一致しません。取得を中止しました');
  const data02=html.match(/<div\b[^>]*class\s*=\s*["'][^"']*\bRaceData02\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1];
  const stated=Number(text(data02||'').match(/(\d{1,2})頭/)?.[1]||0);if(stated&&stated!==rows.length)throw new ImportError('取得できた頭数と出馬表の頭数が一致しません。保存せず中止しました');
  const warnings=[];if(rows.some(r=>!r.jockey||!r.sex||r.age===null||!r.gate_number))warnings.push('取得元で未定または確認できない項目は空欄です。保存前に確認してください。');
  if(rows.some(r=>r.odds===null||r.popularity===null))warnings.push('人気・単勝オッズが未掲載または取得できない馬は空欄です。既存の登録値は消しません。取得時点の値で、自動更新はしません。');
  if(spec.provider==='netkeiba')warnings.push('騎手名は取得元の略記を含みます。必要なら確認画面で修正できます。');
  return {version:1,source,rows,warnings};
}
async function readLimited(response,limit){
  const declared=Number(response.headers.get('content-length')||0);if(declared>limit)throw new ImportError('取得したページが大きすぎるため中止しました',502,'SIZE');
  if(!response.body)throw new ImportError('取得元からデータが返りませんでした',502,'UPSTREAM');
  const reader=response.body.getReader(),parts=[];let length=0;try{for(;;){const part=await reader.read();if(part.done)break;length+=part.value.length;if(length>limit)throw new ImportError('取得したページが大きすぎるため中止しました',502,'SIZE');parts.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
  const bytes=new Uint8Array(length);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length;}return bytes;
}
function decodePage(bytes,contentType){
  const prefix=new TextDecoder('ascii').decode(bytes.subarray(0,6000)),declared=(contentType+' '+prefix).match(/charset\s*=\s*["']?([\w-]+)/i)?.[1]?.toLowerCase()||'utf-8';
  const encoding=/^(?:euc-jp|eucjp)$/.test(declared)?'euc-jp':/^(?:shift[-_]?jis|sjis|windows-31j|cp932)$/.test(declared)?'shift_jis':/^(?:utf-8|utf8|us-ascii)$/.test(declared)?'utf-8':null;
  if(!encoding)throw new ImportError('取得元の文字コードに対応できませんでした',502,'ENCODING');
  try{return new TextDecoder(encoding,{fatal:true}).decode(bytes);}catch{throw new ImportError('取得元の文字を正しく読み取れませんでした',502,'ENCODING');}
}
async function supplementNetkeibaMarket(card,spec,fetchImpl,signal){
  const u=new URL('https://race.netkeiba.com/api/api_get_jra_odds.html');
  for(const [key,value] of Object.entries({pid:'api_get_jra_odds',input:'UTF-8',output:'jsonp',race_id:spec.raceId,type:'1',action:'init',sort:'odds',compress:'0',callback:'zonoKeibaOdds'}))u.searchParams.set(key,value);
  try{
    const response=await fetchImpl(u.href,{redirect:'error',signal:AbortSignal.any([signal,AbortSignal.timeout(5000)]),headers:{'Accept':'application/json,text/javascript','User-Agent':SOURCE_USER_AGENT,'Referer':spec.url}});
    if(!response.ok)throw Error('Unavailable');
    const raw=new TextDecoder().decode(await readLimited(response,128000)),match=raw.trim().match(/^zonoKeibaOdds\((\{[\s\S]*\})\);?$/);
    if(!match)throw Error('Unexpected response');
    const data=JSON.parse(match[1]);
    if(data.status==='yoso'){
      card.rows.forEach(row=>{row.odds=null;row.popularity=null;});
      card.warnings.push('発売前の予想オッズは取り込みません。人気・単勝オッズは発売開始後に再取得してください。');return;
    }
    const values=data.data?.odds?.['1'];if(!['result','middle'].includes(data.status)||!values||typeof values!=='object'||Array.isArray(values))throw Error('No actual odds');
    const numbers=new Set(card.rows.map(row=>row.horse_number)),seen=new Set(),updates=[];
    for(const [key,value] of Object.entries(values)){
      const number=Number(key);if(!/^(?:0?[1-9]|1[0-8])$/.test(key)||!numbers.has(number)||seen.has(number)||!Array.isArray(value))throw Error('Horse number mismatch');
      seen.add(number);updates.push({number,odds:marketNumber(value[0],'odds'),popularity:marketNumber(value[2],'popularity')});
    }
    for(const update of updates){const row=card.rows.find(row=>row.horse_number===update.number);row.odds=update.odds;row.popularity=update.popularity;}
    if(card.rows.every(row=>row.odds!==null&&row.popularity!==null))card.warnings=card.warnings.filter(w=>!w.startsWith('人気・単勝オッズが未掲載'));
  }catch{
    card.warnings.push('人気・単勝オッズの追加取得ができませんでした。出走馬は取得済みです。空欄の項目は既存値を保持します。');
  }
}
function validateRaceIdentity(race){
  const d=String(race?.race_date||''),check=new Date(d+'T00:00:00Z');
  if(!/^20\d{2}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(check.getTime())||check.toISOString().slice(0,10)!==d||!VENUES.includes(race?.venue)||!Number.isInteger(race?.race_number)||race.race_number<1||race.race_number>12)throw new ImportError('更新対象のレース情報を確認してください',400,'RACE');
}
async function publicHtml(url,fetchImpl,signal){
  const response=await fetchImpl(url,{redirect:'error',signal,headers:{'Accept':'text/html,application/xhtml+xml','Accept-Language':'ja,en;q=0.5','User-Agent':SOURCE_USER_AGENT}});
  if(!response.ok||!/text\/html|application\/xhtml\+xml/i.test(response.headers.get('content-type')||''))throw new ImportError('公式ページを取得できませんでした（HTTP '+response.status+'）。既存データは保持します',502,'UPSTREAM');
  return decodePage(await readLimited(response,MAX_BYTES),response.headers.get('content-type')||'');
}
function officialLinks(html,race,resultPath=null){
  for(const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
    const row=tr[1],cs=cells(row),date=text(cs.find(c=>has(c,/^date$/))?.html||'').match(/^(\d{1,2})月(\d{1,2})日/),venue=text(cs.find(c=>has(c,/^place$/))?.html||'');
    if(!date||race.race_date.slice(5)!==date[1].padStart(2,'0')+'-'+date[2].padStart(2,'0')||venue!==race.venue||!/^\s*(?:芝|ダ)/.test(text(cs.find(c=>has(c,/^course$/))?.html||'')))continue;
    const links=[...row.matchAll(/<a\b([^>]*)>/gi)].map(m=>attr(m[1],'href')),home=links.find(h=>/^\/keiba\/g1\/[a-z0-9_-]+\.html$/.test(h)),result=links.find(h=>new RegExp('^/datafile/seiseki/(?:g1/[a-z0-9_-]+/result/[a-z0-9_-]+'+race.race_date.slice(0,4)+'|replay/'+race.race_date.slice(0,4)+'/\\d{3})\\.html$').test(h));
    if(!home&&!result||resultPath&&result!==resultPath)continue;
    return {card:home?'https://www.jra.go.jp'+home.replace(/\.html$/,'/syutsuba.html'):null,result:result?'https://www.jra.go.jp'+result:null};
  }return null;
}
function jraResultRows(html,card){
  const places=new Map();
  for(const tr of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
    const cs=cells(tr[1]),n=Number(text(cs.find(c=>has(c,/^num$/))?.html||'')),place=text(cs.find(c=>has(c,/^place$/))?.html||'');if(!n||!place)continue;
    const status=/^\d{1,2}$/.test(place)?'finished':({取消:'scratched',除外:'excluded',中止:'dnf',失格:'disqualified'})[place],finish_position=status==='finished'?Number(place):null;
    if(!status||places.has(n)||finish_position!==null&&(finish_position<1||finish_position>18))throw new ImportError('公式結果が不完全なため結果の更新を止めました',422,'RESULTS');places.set(n,{status,finish_position});
  }
  if(places.size!==card.rows.length||card.rows.some(r=>!places.has(r.horse_number)))throw new ImportError('公式の全馬結果を確認できませんでした',422,'RESULTS');
  const ranks=[...places.values()].filter(r=>r.status==='finished').map(r=>r.finish_position).sort((a,b)=>a-b);
  if(ranks.filter(n=>n<=3).length<3)throw new ImportError('結果が未確定です',422,'RESULTS');
  for(let i=0;i<ranks.length;){if(ranks[i]!==i+1)throw new ImportError('同着を含む公式着順を確認できませんでした',422,'RESULTS');const n=ranks[i];while(ranks[i]===n)i++;}
  card.rows=card.rows.map(r=>({...r,...places.get(r.horse_number)}));card.source.result_complete=true;
}
async function supplementJraMarket(card,spec,fetchImpl,signal,knownLinks=null){
  if(!/\/result\/|\/replay\/20\d{2}\/\d{3}\.html/.test(new URL(spec.url).pathname)||card.rows.every(r=>r.odds!==null&&r.popularity!==null))return;
  if(!knownLinks?.skipCard)try{
    const links=knownLinks||officialLinks(await publicHtml('https://www.jra.go.jp/datafile/seiseki/replay/'+card.source.race_date.slice(0,4)+'/g1.html',fetchImpl,signal),card.source,new URL(spec.url).pathname);
    if(!links?.card)throw Error('Missing card');
    const other=parseRaceCardHtml(await publicHtml(links.card,fetchImpl,signal),normalizeRaceUrl(links.card));
    if(other.source.race_date!==card.source.race_date||other.source.venue!==card.source.venue||other.source.race_number!==card.source.race_number||other.rows.length!==card.rows.length)throw Error('Different race');
    for(const row of card.rows){const r=other.rows.find(r=>r.horse_number===row.horse_number);const alias=card.source.race_date==='2026-11-29'&&card.source.venue==='東京'&&row.horse_number===18&&row.name==='エシカルダイヤモンド'&&r?.name==='エシカルダイヤモン';if(!r||!alias&&r.name!==row.name||r.gate_number!==row.gate_number||r.sex!==row.sex||r.age!==row.age)throw Error('Different horse');}
    for(const row of card.rows){const r=other.rows.find(r=>r.horse_number===row.horse_number);row.odds=r.odds??row.odds;row.popularity=row.popularity??r.popularity;}
    if(card.rows.every(r=>r.odds!==null&&r.popularity!==null))card.warnings=card.warnings.filter(w=>!w.startsWith('人気・単勝オッズが未掲載'));
  }catch{}
  if(card.rows.some(r=>r.odds===null)&&/^\d{12}$/.test(card.source.netkeiba_race_id||'')){
    const officialPopularity=new Map(card.rows.map(r=>[r.horse_number,r.popularity]));
    const nk=normalizeRaceUrl('https://race.netkeiba.com/race/shutuba.html?race_id='+card.source.netkeiba_race_id);
    await supplementNetkeibaMarket(card,nk,fetchImpl,signal);
    for(const row of card.rows)row.popularity=officialPopularity.get(row.horse_number)??row.popularity;
  }
  if(card.rows.every(r=>r.odds!==null&&r.popularity!==null))card.warnings=card.warnings.filter(w=>!w.startsWith('人気・単勝オッズが未掲載'));
  else card.warnings.push('取得できない単勝オッズは空欄のまま、既存値がある場合は保持します。');
}
function createRaceCardHandler({fetchImpl=fetch,now=()=>Date.now(),timeoutMs=20000}={}){
  const cache=new Map(),lastRequest=new Map();
  return async function handler(req,res){
    res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');
    const send=(status,value)=>{res.statusCode=status;res.setHeader('Content-Type','application/json; charset=utf-8');res.end(JSON.stringify(value));};
    if(req.method!=='POST'){res.setHeader('Allow','POST');return send(405,{error:'ログイン後、アプリの出馬表URL欄から取得してください。',version:1});}
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
    try{
      const token=String(req.headers?.authorization||'').match(/^Bearer ([a-zA-Z0-9._~-]{20,6000})$/)?.[1];if(!token)throw new ImportError('ログインし直してから取得してください',401,'AUTH');
      if(!String(req.headers?.['content-type']||'').includes('application/json'))throw new ImportError('JSON形式で送信してください',400,'REQUEST');
      let body;try{body=typeof req.body==='string'?JSON.parse(req.body):req.body;}catch{throw new ImportError('URLを確認してください',400,'REQUEST');}
      if(!body||Array.isArray(body)||JSON.stringify(body).length>4000)throw new ImportError('URLを確認してください',400,'REQUEST');
      if(body.mode!==undefined&&body.mode!=='refresh')throw new ImportError('取得方法を確認してください',400,'REQUEST');
      if(body.mode==='refresh')validateRaceIdentity(body.race);
      let spec=body.mode==='refresh'?null:normalizeRaceUrl(body.url);const authHeaders={apikey:SUPABASE_KEY,Authorization:'Bearer '+token};
      const userResponse=await fetchImpl(SUPABASE_URL+'/auth/v1/user',{headers:authHeaders,signal:controller.signal,redirect:'error'});
      if(!userResponse.ok)throw new ImportError('ログインし直してから取得してください',401,'AUTH');
      const user=JSON.parse(new TextDecoder().decode(await readLimited(userResponse,64000)));
      if(!/^[0-9a-f-]{36}$/i.test(user.id||''))throw new ImportError('ログインを確認できませんでした',401,'AUTH');
      const ownerResponse=await fetchImpl(SUPABASE_URL+'/rest/v1/app_owner?select=user_id&user_id=eq.'+user.id,{headers:authHeaders,signal:controller.signal,redirect:'error'});
      if(!ownerResponse.ok)throw new ImportError('アクセス権を確認できませんでした',403,'OWNER');
      const owners=JSON.parse(new TextDecoder().decode(await readLimited(ownerResponse,16000)));
      if(!Array.isArray(owners)||!owners.some(o=>o.user_id===user.id))throw new ImportError('このアカウントにはアクセス権がありません',403,'OWNER');
      let links=null;
      if(body.mode==='refresh'){
        if(lastRequest.has(user.id)&&now()-lastRequest.get(user.id)<5000)throw new ImportError('続けて取得せず、5秒ほど待ってからお試しください',429,'RATE');
        links=officialLinks(await publicHtml('https://www.jra.go.jp/datafile/seiseki/replay/'+body.race.race_date.slice(0,4)+'/jyusyo.html',fetchImpl,controller.signal),body.race);
        if(!links)throw new ImportError('このレースはJRA平地重賞の公式一覧で確認できませんでした。登録済みデータは保持しています',422,'UNSUPPORTED_RACE');
        spec=normalizeRaceUrl(links.result||links.card);
      }
      const withResults=body.include_results===true||body.mode==='refresh',cacheKey=spec.url+(withResults?'|results':'');
      const previous=cache.get(cacheKey);if(previous&&previous.expires>now()){
        if(body.mode==='refresh'&&(previous.value.source.race_date!==body.race.race_date||previous.value.source.venue!==body.race.venue||previous.value.source.race_number!==body.race.race_number))throw new ImportError('公式ページが更新対象のレースと一致しません',422,'RACE');
        return send(200,previous.value);
      }
      if(lastRequest.has(user.id)&&now()-lastRequest.get(user.id)<5000)throw new ImportError('続けて取得せず、5秒ほど待ってからお試しください',429,'RATE');
      lastRequest.set(user.id,now());if(lastRequest.size>8)lastRequest.delete(lastRequest.keys().next().value);
      spec=await resolveJraCardUrl(spec,fetchImpl,controller.signal);
      let url=spec.url,response;
      for(let count=0;count<3;count++){
        response=await fetchImpl(url,{redirect:'manual',signal:controller.signal,headers:{'Accept':'text/html,application/xhtml+xml','Accept-Language':'ja,en;q=0.5','User-Agent':SOURCE_USER_AGENT}});
        if([301,302,303,307,308].includes(response.status)){
          const location=response.headers.get('location');if(!location)throw new ImportError('取得元の転送先を確認できませんでした',502,'UPSTREAM');
          const next=normalizeRaceUrl(new URL(location,url).href),oldUrl=new URL(url),newUrl=new URL(next.url);
          if(next.provider!==spec.provider||newUrl.pathname!==oldUrl.pathname||newUrl.search!==oldUrl.search||next.url===url||count===2)throw new ImportError('取得元が別のページへ転送しました。出馬表のURLを確認してください',502,'UPSTREAM');
          url=next.url;continue;
        }break;
      }
      if(!response?.ok){
        let unavailable='';
        if(response?.status===503&&/text\/html/i.test(response.headers.get('content-type')||'')){
          try{unavailable=text(decodePage(await readLimited(response,MAX_BYTES),response.headers.get('content-type')||''));}catch{}
        }
        if(/メンテナンス|maintenance/i.test(unavailable))throw new ImportError('取得元がメンテナンス中です。サービス再開後にもう一度取得してください。アプリの登録済みデータは保持されています',503,'MAINTENANCE');
        if(response?.status===403)throw new ImportError('取得元がアプリからのアクセスを拒否しました（HTTP 403）。ページがブラウザで開けても取得できない場合があります',502,'UPSTREAM_HTTP_403');
        if(response?.status===404)throw new ImportError('出馬表のページが見つかりません（HTTP 404）。ページを開いてURLを確認してください',422,'UPSTREAM_HTTP_404');
        throw new ImportError('取得元が出馬表を返しませんでした（HTTP '+(response?.status||'不明')+'）。URLとページの公開状態を確認してください',502,'UPSTREAM_HTTP_'+(response?.status||'UNKNOWN'));
      }
      const contentType=response.headers.get('content-type')||'';if(!/text\/html|application\/xhtml\+xml/i.test(contentType))throw new ImportError('取得元が出馬表を返しませんでした',502,'UPSTREAM');
      const html=decodePage(await readLimited(response,MAX_BYTES),contentType),value=parseRaceCardHtml(html,spec);
      if(spec.provider==='netkeiba'&&value.rows.some(row=>row.odds===null||row.popularity===null))await supplementNetkeibaMarket(value,spec,fetchImpl,controller.signal);
      if(spec.provider==='jra'){
        if(withResults&&(/\/result\/|\/replay\/20\d{2}\/\d{3}\.html/.test(new URL(spec.url).pathname)||/\/JRADB\/accessS\.html$/.test(new URL(spec.url).pathname)))jraResultRows(html,value);
        await supplementJraMarket(value,spec,fetchImpl,controller.signal,links);
      }
      if(body.mode==='refresh'&&(value.source.race_date!==body.race.race_date||value.source.venue!==body.race.venue||value.source.race_number!==body.race.race_number))throw new ImportError('公式ページが更新対象のレースと一致しません',422,'RACE');
      cache.set(cacheKey,{value,expires:now()+(value.rows.some(r=>r.odds===null||r.popularity===null)?60000:15*60*1000)});if(cache.size>32)cache.delete(cache.keys().next().value);
      return send(200,value);
    }catch(e){return send(e instanceof ImportError?e.status:controller.signal.aborted?504:502,{error:e instanceof ImportError?e.message:controller.signal.aborted?'取得に時間がかかりすぎたため中止しました。時間を置いてお試しください。':'ページを取得できませんでした。時間を置くか文字貼り付けを使ってください。',code:e instanceof ImportError?e.code:'CONNECTION'});}
    finally{clearTimeout(timer);}
  };
}
module.exports=createRaceCardHandler();
module.exports.createRaceCardHandler=createRaceCardHandler;
module.exports.normalizeRaceUrl=normalizeRaceUrl;
module.exports.parseRaceCardHtml=parseRaceCardHtml;
module.exports.decodePage=decodePage;
module.exports.supplementNetkeibaMarket=supplementNetkeibaMarket;
module.exports.supplementJraMarket=supplementJraMarket;
module.exports.jraResultRows=jraResultRows;

module.exports.resolveJraCardUrl=resolveJraCardUrl;
module.exports.jraCardLink=jraCardLink;
