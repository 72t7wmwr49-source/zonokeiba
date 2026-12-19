// Public JRA data only. This endpoint never connects to the user's database.
const {parseRaceCardHtml,normalizeRaceUrl,decodePage,supplementJraMarket,resolveJraCardUrl}=require('./race-card.js');
const ORIGIN='https://www.jra.go.jp';
const HEADERS={'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36','Accept':'text/html,application/xhtml+xml','Accept-Language':'ja,en;q=0.5'};
const VENUES=['札幌','函館','福島','新潟','東京','中山','中京','京都','阪神','小倉'];
const plain=s=>String(s||'').replace(/<!--[^]*?-->/g,'').replace(/<[^>]*>/g,' ').replace(/&#(x[\da-f]+|\d+);/gi,(_,n)=>{const v=n[0].toLowerCase()==='x'?parseInt(n.slice(1),16):Number(n);return v>0&&v<0x110000?String.fromCodePoint(v):'';}).replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').normalize('NFKC').replace(/\s+/g,' ').trim();
function cell(row,cls){return [...row.matchAll(/<t[dh]\b([^>]*)>([^]*?)<\/t[dh]>/gi)].find(m=>new RegExp('class=["\'][^"\']*\\b'+cls+'\\b').test(m[1]))?.[2]||'';}
function part(html,cls){
  const open=new RegExp('<([a-z]+)\\b[^>]*class=["\'][^"\']*\\b'+cls+'\\b[^"\']*["\'][^>]*>','i').exec(html);if(!open)return '';
  const tag=open[1],tail=html.slice(open.index+open[0].length),tags=new RegExp('<\\/?'+tag+'\\b[^>]*>','gi');let depth=1;
  for(const m of tail.matchAll(tags)){depth+=m[0][1]==='/'?-1:1;if(!depth)return tail.slice(0,m.index);}return '';
}
function officialUrl(href,re){const u=new URL(href,ORIGIN);if(u.origin!==ORIGIN||u.search||u.hash||!re.test(u.pathname))throw Error('公式リンクの形式が変わりました');return u.href;}
function parseCalendar(html,year){
  const races=[];
  for(const m of html.matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi)){
    const row=m[1],date=plain(cell(row,'date')).match(/^(\d{1,2})月(\d{1,2})日/),course=plain(cell(row,'course')).match(/^(芝|ダ)\s*([\d,]+)\s*メートル/);
    if(!date||!course)continue; // excludes both jump G1s
    const race=cell(row,'race'),href=race.match(/href=["']([^"']+)["']/)?.[1],venue=plain(cell(row,'place'));
    if(!href||!VENUES.includes(venue))throw Error('公式開催一覧を確認できません');
    const page=officialUrl(href,/^\/keiba\/g1\/[a-z0-9_-]+\.html$/),key=new URL(page).pathname.match(/\/([\w-]+)\.html$/)[1],race_date=year+'-'+date[1].padStart(2,'0')+'-'+date[2].padStart(2,'0');
    if(new Date(race_date+'T00:00:00Z').toISOString().slice(0,10)!==race_date)throw Error('開催日が不正です');
    const resultHref=cell(row,'result').match(/href=["']([^"']+)["']/)?.[1];
    const result_url=resultHref?officialUrl(resultHref,new RegExp('^/datafile/seiseki/g1/[a-z0-9_-]+/result/[a-z0-9_-]+'+year+'\\.html$')):null;
    races.push({key,race_date,name:plain(race).replace(/^G\s*I\s*/,''),venue,surface:course[1]==='ダ'?'ダート':'芝',distance:Number(course[2].replaceAll(',','')),card_url:ORIGIN+'/keiba/g1/'+key+'/syutsuba.html',result_url});
  }
  if(races.length<20||races.length>30||new Set(races.map(r=>r.key)).size!==races.length)throw Error('GⅠ開催一覧が不完全です');return races;
}
function parseRace(html,url,schedule,isResult=false){
  const parsed=parseRaceCardHtml(html,normalizeRaceUrl(url)),caption=html.match(/<caption\b[^>]*>([^]*?)<\/caption>/i)?.[1]||'',info=plain(caption);
  if(parsed.source.race_date!==schedule.race_date||parsed.source.venue!==schedule.venue)throw Error('開催一覧と出馬表の日付・会場が一致しません');
  if(parsed.source.distance!==schedule.distance||parsed.source.surface!==schedule.surface)throw Error('コースが開催一覧と一致しません');
  if(parsed.rows.some(r=>!r.gate_number))throw Error('枠順が未発表です');
  const name=parsed.source.name;if(!name||name.length>120)throw Error('レース名が不明です');
  const places=new Map();
  if(isResult)for(const m of html.matchAll(/<tr\b[^>]*>([^]*?)<\/tr>/gi)){
    const n=Number(plain(cell(m[1],'num'))),v=plain(cell(m[1],'place'));if(!n||!v)continue;
    const status=/^\d{1,2}$/.test(v)?'finished':({取消:'scratched',除外:'excluded',中止:'dnf',失格:'disqualified'})[v],finish_position=status==='finished'?Number(v):null;
    if(!status||places.has(n)||finish_position!==null&&(finish_position<1||finish_position>18))throw Error('全馬の着順を確認できません');places.set(n,{status,finish_position});
  }
  const rows=parsed.rows.map(r=>({...r,...(isResult?places.get(r.horse_number):{status:'pending',finish_position:null})}));
  if(isResult&&(places.size!==rows.length||rows.some(r=>!r.status)||rows.filter(r=>r.finish_position<=3&&r.finish_position!==null).length<3))throw Error('結果が未確定です');
  // Equal ranks are allowed; subsequent ranks must skip the tied positions.
  if(isResult){const ranks=rows.filter(r=>r.status==='finished').map(r=>r.finish_position).sort((a,b)=>a-b);for(let i=0;i<ranks.length;){if(ranks[i]!==i+1)throw Error('着順が連続していません');const v=ranks[i];while(ranks[i]===v)i++;}}
  return {...schedule,name,race_number:parsed.source.race_number,netkeiba_race_id:parsed.source.netkeiba_race_id,grade:'GⅠ',weather:parsed.source.weather,track_condition:parsed.source.track_condition,result_complete:isResult,rows};
}
async function getHtml(url,fetcher,signal){
  const u=new URL(url);if(u.origin!==ORIGIN)throw Error('Invalid source');
  if(/^\/JRADB\/accessD\.html$/.test(u.pathname)){normalizeRaceUrl(url);}else if(!/^\/(?:keiba\/g1\/|datafile\/seiseki\/)/.test(u.pathname)||u.search)throw Error('Invalid source');
  const response=await fetcher(url,{headers:HEADERS,redirect:'error',signal});if(!response.ok)throw Error('JRA HTTP '+response.status);
  if(!response.headers.get('content-type')?.includes('text/html'))throw Error('JRAからHTMLが返りません');
  const reader=response.body.getReader(),parts=[];let size=0;
  try{for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>2*1024*1024)throw Error('ページが大きすぎます');parts.push(value);}}finally{await reader.cancel().catch(()=>{});}
  const data=new Uint8Array(size);let pos=0;for(const p of parts){data.set(p,pos);pos+=p.length;}return decodePage(data,response.headers.get('content-type'));
}
async function collectG1({fetcher=fetch,now=new Date()}={}){
  const today=new Date(now.getTime()+9*3600000).toISOString().slice(0,10),shift=n=>new Date(Date.parse(today+'T00:00:00Z')+n*86400000).toISOString().slice(0,10),from=shift(-14),until=shift(10),years=[...new Set([Number(from.slice(0,4)),Number(today.slice(0,4)),Number(until.slice(0,4))])];
  const signal=AbortSignal.timeout(24000),warnings=[],calendar=[];
  for(const year of years){try{calendar.push(...parseCalendar(await getHtml(ORIGIN+'/datafile/seiseki/replay/'+year+'/g1.html',fetcher,signal),year));}catch(e){if(year===Number(today.slice(0,4)))throw e;warnings.push(year+'年の開催一覧はまだ取得できません');}}
  const targets=calendar.filter(r=>r.race_date>=from&&r.race_date<=until);if(targets.length>6)throw Error('取得対象が多すぎます');
  const races=[];
  // At most two races concurrently; the endpoint cannot be pointed at arbitrary URLs.
  for(let start=0;start<targets.length;start+=2){await Promise.all(targets.slice(start,start+2).map(async race=>{
    let result,card;
    if(race.result_url&&race.race_date<=today){try{result=parseRace(await getHtml(race.result_url,fetcher,signal),race.result_url,race,true);}catch{warnings.push(race.name+'：結果の公開・形式を確認できません。次回再試行します');}}
    try{const spec=await resolveJraCardUrl(normalizeRaceUrl(race.card_url),fetcher,signal);card=parseRace(await getHtml(spec.url,fetcher,signal),spec.url,race);card.card_source_url=spec.url;}catch{if(!result)warnings.push(race.name+'：出馬表の公開待ち、または取得できません。次回再試行します');}
    if(result){if(card)result.card_source_url=card.card_source_url;if(card)for(const row of result.rows){const c=card.rows.find(c=>c.horse_number===row.horse_number&&plain(c.name)===plain(row.name));if(c)row.odds=row.odds??c.odds;}
      if(result.rows.some(r=>r.odds===null)){const market={source:{...result,url:race.result_url,provider:'jra'},rows:result.rows,warnings:[]};await supplementJraMarket(market,normalizeRaceUrl(race.result_url),fetcher,signal,{skipCard:true});result.rows=market.rows;warnings.push(...market.warnings.map(w=>race.name+'：'+w));}
      races.push(result);
    }else if(card)races.push(card);
  }));}
  return {version:1,provider:'jra',generated_at:now.toISOString(),today,window:{from,until},races:races.sort((a,b)=>a.race_date.localeCompare(b.race_date)),warnings};
}
function createHandler(deps={}){return async(req,res)=>{
  res.setHeader('X-Content-Type-Options','nosniff');
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
  if(new URL(req.url,'https://example.invalid').search)return res.status(400).json({error:'Parameters are not supported'});
  try{const data=await collectG1(deps);res.setHeader('Cache-Control','public, s-maxage=900, stale-while-revalidate=300');return res.status(200).json(data);}
  catch{res.setHeader('Cache-Control','no-store');return res.status(503).json({error:'JRAの公式情報を取得できません。既存の記録は変更せず次回再試行します。'});}
};}
module.exports=createHandler();Object.assign(module.exports,{createHandler,parseCalendar,parseRace,collectG1});
