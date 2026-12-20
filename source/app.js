import {horseDemographics,entryDemographics,sexAgeLabel,japanYear} from './horse-info.js';
import {SUPABASE_URL,SUPABASE_KEY} from './config.js';
import {createRosterImport} from './roster-ui.js';
import {createRaceUrlRegistration} from './race-url-ui.js';
import {fetchRaceCard} from './url-core.js';
import {expandBets,betCount,groupPurchasedTickets} from './ticket-core.js';
import {parseTopNumbers,validatePartialResults} from './result-core.js';
import {VENUES,MARKS,TYPES,STATUSES,yen,pct,esc,normalize,integer,validateTicket,model,totals,rankings,recordRankings,rankingOverview,jockeyKey,jockeyProfile} from './core.js';

const app=document.querySelector('#app'),nav=document.querySelector('#nav'),tools=document.querySelector('#tools'),notice=document.querySelector('#notice');
const db=window.supabase.createClient(SUPABASE_URL,SUPABASE_KEY);
const TABLES=['horses','races','race_entries','predictions','tickets','ticket_combinations','ticket_horses'];
let raw={},m,session,busy=false,ready=false,loadGeneration=0,memoryId,syncStatus=null,refreshReport=[];
const roster=createRosterImport({db,getModel:()=>m,run,goto,refresh:()=>{if(route().name==='roster'&&session)render();}});
const urlRegistration=createRaceUrlRegistration({db,getModel:()=>m,run,goto,refresh:()=>{if(route().name==='register'&&session)render();}});
const options=(items,value)=>items.map(x=>{const [v,label]=Array.isArray(x)?x:[x,x];return `<option value="${esc(v)}" ${String(value??'')===String(v)?'selected':''}>${esc(label)}</option>`;}).join('');
const input=(label,name,value='',type='text',extra='')=>`<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select=(label,name,items,value)=>`<label>${label}<select name="${name}">${options(items,value)}</select></label>`;
const noRecords=text=>`<p class="empty">${text||'まだ記録がありません。'}</p>`;
const link=(kind,id,text)=>`<a class="link" href="#${kind}/${encodeURIComponent(id)}">${esc(text)}</a>`;
const badge=(text,on=false)=>`<span class="badge ${on?'selected':''}">${esc(text)}</span>`;
const net=n=>`<span class="${n>0?'positive':n<0?'negative':''}">${yen(n)}</span>`;
const nullableNumber=(f,name,min,max)=>String(f.get(name)||'').trim()===''?null:integer(f.get(name),min,max);
function message(text,error=false){notice.textContent=text;notice.className=error?'error':'';}
function explain(e){
  const s=String(e?.message||e);
  if(/PGRST202|function.*not find|schema cache/i.test(s)) return 'URLからのレース一括登録に必要な追加SQL（v6.8）を先に実行してください。';
  if(/duplicate key|unique constraint/i.test(s)) return '同じ開催日・競馬場・レース番号、または馬番・出走馬が登録済みです。取消済みの記録も確認してください。';
  if(/fetch|network/i.test(s)) return '通信できませんでした。接続を確認して再試行してください。';
  return s;
}
async function query(p){const {data,error}=await p;if(error)throw error;return data;}
function predictionMarkControl(entry){
  const mark=m.predictionBy.get(entry.id)?.mark||'無印',name=m.horseBy.get(entry.horse_id)?.name||'';
  return `<select class="mark-select" data-entry-mark="${entry.id}" aria-label="${entry.horse_number}番 ${esc(name)}の印">${options(MARKS,mark)}</select>`;
}
async function savePredictionMark(entryId,mark){
  if(!m.entryBy.has(entryId))throw Error('出走馬が見つかりません。最新の記録に更新してください');
  if(!MARKS.includes(mark))throw Error('予想印を選択してください');
  await query(db.from('predictions').upsert({entry_id:entryId,mark},{onConflict:'entry_id'}).select('entry_id').single());
}
async function changePredictionMark(control){
  const entryId=control.dataset.entryMark,previous=m.predictionBy.get(entryId)?.mark||'無印',mark=control.value;
  if(busy){control.value=previous;return;}
  await run(async()=>{try{await savePredictionMark(entryId,mark);}catch(error){control.value=previous;throw error;}},'印を保存しました。');
}
async function load(){
  const generation=++loadGeneration,snapshot={};
  const statusRequest=Promise.resolve(db.rpc('keiba_sync_status_v7')).then(({data,error})=>error?null:data).catch(()=>null);
  await Promise.all(TABLES.map(async table=>{
    const rows=[];const key=table==='predictions'?'entry_id':table==='ticket_horses'?'combination_id':'id';
    for(let from=0;;from+=500){
      let request=db.from(table).select('*').order(key,{ascending:true});
      if(table==='ticket_horses')request=request.order('position',{ascending:true});
      const page=await query(request.range(from,from+499));rows.push(...page);if(page.length<500)break;
    }snapshot[table]=rows;
  }));
  const status=await statusRequest;
  if(generation!==loadGeneration||!session)return;
  syncStatus=status;
  raw=snapshot;m=model(raw);
}
function automaticG1Info(){
  const stamp=syncStatus?.succeeded_at?new Date(syncStatus.succeeded_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}):'';
  return `<p class="sync-note"><strong>GⅠ自動取込 ${syncStatus?.enabled?'ON':'未設定'}</strong> · ${syncStatus?.enabled?'出馬表・全馬の結果を1時間ごとに確認。購入馬券・払戻金・返還金は手入力です。':'設定を完了すると、JRA平地GⅠの出馬表と結果が自動で追加されます。'}${stamp?`<br><small>最終取得 ${esc(stamp)}${syncStatus.warning?' · '+esc(syncStatus.warning):''}</small>`:syncStatus?.enabled?'<br><small>最初の取得を待っています。</small>':''}</p>`;
}
function recordedRaceRefreshInfo(){return `<section><h2>登録済みの情報を更新</h2><button data-action="refresh-recorded">人気・オッズ・公式結果をまとめて更新</button><p class="note">登録済みのJRA平地重賞を公式ページと照合します。印・購入馬券・払戻金・返還金は保持します。未掲載の情報は既存値を消しません。</p>${refreshReport.length?`<details open><summary>今回の更新結果</summary>${refreshReport.map(r=>`<p class="note">${esc(r.name)}：${esc(r.message)}</p>`).join('')}</details>`:''}</section>`;}
async function refreshRecordedRaces(){
  const targets=[...m.races];refreshReport=[];
  await run(async()=>{
    for(const [index,race] of targets.entries()){
      message(`${index+1}/${targets.length}：${race.name} の人気・オッズ・結果を確認しています…`);
      try{
        let card;for(let attempt=0;attempt<2;attempt++){try{card=await fetchRaceCard({race,db,refresh:true});break;}catch(e){if(e.status!==429||attempt)throw e;await new Promise(resolve=>setTimeout(resolve,5100));}}
        const rows=card.rows.map(row=>{const entry=m.entries.find(e=>e.race_id===race.id&&e.horse_number===row.horse_number);return {...row,...(entry?{horse_id:entry.horse_id}:{})};});
        const data=await query(db.rpc('save_keiba_url_v8',{p_request:crypto.randomUUID(),p_race:race.id,p_source:card.source,p_entries:rows,p_results:card.source.result_complete===true}));
        refreshReport.push({name:race.name,message:`人気・オッズ ${data.market_count}/${rows.length}頭${data.results_updated?'、全馬の結果を反映':'。公式結果は未公開のため保持'}${card.warnings.length?'。'+card.warnings.join(' '):''}`});
      }catch(e){refreshReport.push({name:race.name,message:'更新保留：'+explain(e)});}
      if(index<targets.length-1)await new Promise(resolve=>setTimeout(resolve,5100));
    }
  },'登録済みレースの確認が終わりました。各レースの更新結果をご確認ください。');
}
async function run(action,success='保存しました。',write=true){
  if(busy)return;busy=true;message('');app.setAttribute('aria-busy','true');document.querySelectorAll('button,[data-entry-mark]').forEach(b=>b.disabled=true);
  let committed=false;const previousRoute=location.hash;
  try{await action();committed=true;await load();if(!session)return;render();if(location.hash!==previousRoute)showPageTop();message(success);}
  catch(e){message((committed&&write?'保存は完了しましたが、最新データを取得できませんでした。再読み込みしてください。\n':'')+explain(e),true);}
  finally{busy=false;app.removeAttribute('aria-busy');document.querySelectorAll('button,[data-entry-mark]').forEach(b=>b.disabled=false);}
}
function route(){const [p,q='']=(location.hash.slice(1)||'home').split('?');const [name,id]=p.split('/');return {name,id:decodeURIComponent(id||''),params:new URLSearchParams(q)};}
function goto(hash){if(location.hash===`#${hash}`)render();else location.hash=hash;}
function getPeriod(params){return params.get('period')||'';}
function periodFilter(value){return `<label>集計期間<input name="period" value="${esc(value)}" placeholder="全期間 / 2026 / 2026-11" pattern="[0-9]{4}(-[0-9]{2})?"></label>`;}
function formValues(form){return new FormData(form);}
function navigateFilters(form,name){const params=new URLSearchParams();for(const [k,v] of new FormData(form))if(v)params.set(k,v);goto(`${name}?${params}`);}
function canRecordTickets(r){
  if(!r.finalized)return true;
  const entries=m.entries.filter(e=>e.race_id===r.id);
  return entries.length>=3&&entries.every(e=>e.status==='finished'?Number.isInteger(e.finish_position)&&e.finish_position>=1&&e.finish_position<=18:['scratched','excluded','dnf','disqualified'].includes(e.status))&&entries.filter(e=>e.status==='finished'&&e.finish_position<=3).length>=3;
}
function raceCards(rs){return rs.map(r=>{
  const stats=m.sums(r),entries=m.entries.filter(e=>e.race_id===r.id),marked=mark=>entries.filter(e=>m.predictionBy.get(e.id)?.mark===mark).sort((a,b)=>a.horse_number-b.horse_number).map(e=>esc(m.horseBy.get(e.horse_id)?.name)).join('・')||'—';
  const podium=[1,2,3].map(rank=>{const names=entries.filter(e=>e.status==='finished'&&e.finish_position===rank).map(e=>esc(m.horseBy.get(e.horse_id)?.name));return '<div><span>'+rank+'着</span><strong>'+ (names.join('・')||'—')+'</strong></div>';}).join('');
  return `<article class="row race-summary"><div class="between"><small>${esc(r.race_date)} ${esc(r.venue)} ${r.race_number}R</small>${badge(stats.done?'確定':r.finalized?(stats.count?'馬券未確定':'結果登録済み'):'未確定',stats.done)}</div><h3>${link('race',r.id,r.name)} ${r.grade?badge(r.grade):''}</h3><div class="race-summary-horses"><div class="summary-marks"><div><span>◎</span><strong>${marked('◎')}</strong></div><div><span>○</span><strong>${marked('○')}</strong></div></div><div class="summary-podium" aria-label="上位3頭">${podium}</div></div><div class="statusline"><span>購入 ${yen(stats.amount)}</span><span>払戻 ${stats.done?yen(stats.payout):'—'}</span><span>返還 ${stats.done?yen(stats.refund):'—'}</span><span>${stats.done?net(stats.net):'収支 未確定'}</span>${stats.done?badge(stats.refund===stats.amount?'全額返還':stats.hit?'的中':'不的中',stats.hit):''}</div></article>`;
}).join('')||noRecords();}
function currentHorseInfo(h){return horseDemographics(h,m.entries,m.raceBy);}
function raceHorseInfo(e){return entryDemographics(e,m.horseBy.get(e.horse_id),m.raceBy.get(e.race_id),m.entries,m.raceBy);}
function horseCards(hs){return hs.map(h=>`<article class="row between"><div><h3>${link('horse',h.id,h.name)}</h3><small>${esc([sexAgeLabel(currentHorseInfo(h)),h.sire&&`父 ${h.sire}`].filter(Boolean).join(' / '))||'プロフィール未登録'}</small><p class="statusline"><span>選択 ${h.n}回</span><span>◎ ${h.best}回</span><span>勝率 ${pct(h.w,h.d)}（${h.d}走）</span></p>${h.last?`<small>最終選択 ${esc(m.raceBy.get(h.last.race_id).race_date)} ${link('race',h.last.race_id,m.raceBy.get(h.last.race_id).name)}</small>`:''}</div>${photo(h)}</article>`).join('')||noRecords();}
function safeUrl(url){try{const u=new URL(url);return u.protocol==='https:'?u.href:'';}catch{return '';}}
function photo(h){const url=safeUrl(h.photo_url);return url?`<img class="photo" src="${esc(url)}" alt="${esc(h.name)}" referrerpolicy="no-referrer" loading="lazy">`:'<div class="photo placeholder" aria-label="写真未登録">♞</div>';}
function graph(trend){
  if(!trend.length)return noRecords('結果を確定すると、収支の推移が表示されます。');
  const values=[0,...trend.map(t=>t.balance)],low=Math.min(...values),high=Math.max(...values),span=high-low||1;
  const x=i=>20+i/(values.length-1||1)*660,y=v=>150-(v-low)/span*130;
  return `<svg class="chart" viewBox="0 0 700 180" role="img" aria-label="確定レースの累計収支推移。現在 ${esc(yen(values.at(-1)))}"><line x1="20" y1="${y(0)}" x2="680" y2="${y(0)}" stroke="#30363d"/><polyline points="${values.map((v,i)=>`${x(i)},${y(v)}`).join(' ')}" fill="none" stroke="#10b981" stroke-width="3"/><text x="20" y="175">${esc(yen(low))}</text><text x="600" y="20">${esc(yen(high))}</text></svg><div class="chartlabels"><span>${trend[0].race.race_date}</span><span>${trend.at(-1).race.race_date}</span></div><details><summary>各レースの累計収支</summary>${trend.map(t=>`<p>${link('race',t.race.id,`${t.race.race_date} ${t.race.name}`)} ${net(t.balance)}</p>`).join('')}</details>`;
}
function home(){
  const t=totals(m),winningEntries=new Set(m.combos.filter(c=>c.finalized&&Number(c.payout)>0&&m.sums(m.raceBy.get(c.race_id)).done).flatMap(c=>m.comboHorses(c.id).map(e=>e.id))),chosen=m.horses.filter(h=>!h.is_provisional&&h.entries.some(e=>winningEntries.has(e.id)));let h=chosen.find(h=>h.id===memoryId);
  if(!h){h=chosen[Math.floor(Math.random()*chosen.length)];memoryId=h?.id;}
  const memories=h?.entries.filter(e=>winningEntries.has(e.id))||[],last=memories[Math.floor(Math.random()*memories.length)];
  return `<h1>収支と記録</h1><section class="home-totals"><small>確定収支</small><div class="lead">${net(t.net)}</div><p class="muted">確定した購入レースを集計 · 未確定 ${t.pending}レース</p><div class="grid">${[['購入金額',yen(t.amount)],['払戻金',yen(t.payout)],['返還金',yen(t.refund)],['回収率',pct(t.payout+t.refund,t.amount)],['的中率',pct(t.hits,t.denominator)],['購入レース',`${t.purchased}レース`]].map(([k,v])=>`<div class="metric"><small>${k}</small><strong>${v}</strong></div>`).join('')}</div><p class="note">収支＝払戻金＋返還金−購入金額。全額返還レースは的中率の分母から除外します。</p></section><div class="split"><section><h2>累計収支の推移</h2>${graph(t.trend)}</section><section><h2>最高払戻のレース</h2>${t.best?`<div class="lead positive">${yen(m.sums(t.best).payout)}</div>${raceCards([t.best])}`:noRecords('払戻金の記録はまだありません。')}</section></div>${automaticG1Info()}<section><div class="between"><h2>直近のレース</h2><a href="#races">すべて見る →</a></div>${raceCards(m.races.slice(0,5))}</section><section><div class="between"><h2>思い出の一頭</h2><button data-action="memory">別の一頭</button></div>${h?`<div class="profilehero">${photo(h)}<div><h2>${link('horse',h.id,h.name)}</h2><small>的中した買い目の馬</small><p>${link('race',last.race_id,m.raceBy.get(last.race_id).name)}<br><small>${m.raceBy.get(last.race_id).race_date} · ${last.finish_position?`${last.finish_position}着`:STATUSES[last.status]}</small></p></div></div>`:noRecords('的中した買い目の馬が、ここに表示されます。')}</section>`;
}
function racesPage(params){
  const q=normalize(params.get('q')),period=getPeriod(params),venue=params.get('venue'),grade=params.get('grade'),result=params.get('result');
  const rs=m.races.filter(r=>[r.name,r.venue,r.race_date].some(x=>normalize(x).includes(q))&&r.race_date.startsWith(period)&&(!venue||r.venue===venue)&&(!grade||r.grade===grade)&&(!result||(result==='pending'?!m.sums(r).done:result==='hit'?m.sums(r).hit:result==='miss'?m.sums(r).done&&!m.sums(r).hit&&m.sums(r).eligible:m.sums(r).done&&!m.sums(r).eligible)));
  return `<div class="between"><h1>レース履歴</h1><a href="#register">＋ レース登録</a></div><section><form data-filter="races"><div class="filters">${input('レース名・競馬場・日付','q',params.get('q'))}${periodFilter(period)}${select('競馬場','venue',[['','すべて'],...VENUES],venue)}${select('グレード','grade',[['','すべて'],...new Set(m.races.map(r=>r.grade).filter(Boolean))],grade)}${select('結果','result',[['','すべて'],['pending','未確定'],['hit','的中'],['miss','不的中'],['refund','全額返還']],result)}</div><div class="actions"><button class="primary">絞り込む</button><a href="#races">リセット</a><small>${rs.length}件</small></div></form></section>${recordedRaceRefreshInfo()}<section>${raceCards(rs)}</section>${archiveRaces()}`;
}
function archiveRaces(){const rs=(raw.races||[]).filter(r=>r.deleted_at);return rs.length?`<section><details><summary>取消済みレース（${rs.length}件）</summary>${rs.map(r=>`<div class="row between"><span>${esc(r.race_date)} ${esc(r.name)}</span><button data-restore="race" data-id="${r.id}">復元</button></div>`).join('')}</details></section>`:'';}
function horsesPage(params){
  const sort=params.get('sort')||'last',q=normalize(params.get('q'));const hs=m.horses.filter(h=>h.n&&!h.is_provisional&&normalize(h.name).includes(q));
  const date=h=>m.raceBy.get((sort==='first'?h.first:h.last)?.race_id)?.race_date||'';
  hs.sort((a,b)=>sort==='name'?a.name.localeCompare(b.name,'ja'):sort==='n'?b.n-a.n:sort==='best'?b.best-a.best:sort==='rate'?(b.d?b.w/b.d:-1)-(a.d?a.w/a.d:-1):sort==='first'?date(a).localeCompare(date(b)):date(b).localeCompare(date(a)));
  return `<h1>マイホース</h1><p class="muted">購入した馬券に含まれる馬たち。${hs.length}頭</p><section><form data-filter="horses"><div class="formgrid">${input('馬名で探す','q',params.get('q'))}${select('並べ替え','sort',[['last','最終選択日'],['first','初回選択日'],['n','選択回数'],['best','本命回数'],['rate','選択時の勝率'],['name','五十音']],sort)}</div><button class="primary">表示する</button></form></section><section>${horseCards(hs)}</section>`;
}
function raceForm(r={}){
  return `<form data-form="race" data-id="${r.id||''}"><div class="formgrid">${input('開催日','race_date',r.race_date,'date','required')}${select('競馬場','venue',VENUES,r.venue||'東京')}${input('レース番号','race_number',r.race_number,'number','min="1" max="12" required')}${input('レース名','name',r.name,'text','maxlength="160" required')}${select('芝・ダート','surface',[['','未設定'],'芝','ダート','障害',...(r.surface?[[r.surface,r.surface]]:[])],r.surface)}${input('距離（m）','distance',r.distance,'number','min="100" max="10000"')}${select('馬場状態','track_condition',[['','未設定'],'良','稍重','重','不良',...(r.track_condition?[[r.track_condition,r.track_condition]]:[])],r.track_condition)}</div><details><summary>グレード・天候（任意）</summary><div class="formgrid">${select('グレード','grade',[['','未設定'],'GⅠ','GⅡ','GⅢ','リステッド','オープン','3勝','2勝','1勝','未勝利','新馬',...(r.grade?[[r.grade,r.grade]]:[])],r.grade)}${input('天候','weather',r.weather)}</div></details><button class="primary">${r.id?'レース情報を保存':'レースを登録'}</button></form>`;
}
function register(){return `<h1>レースを登録</h1>${urlRegistration.render()}<section><details><summary>URLがないレースを手入力</summary><h2>レース情報を手入力</h2>${raceForm()}</details></section>`;}
function entryForm(r,e={}){
  const p=m.predictionBy.get(e.id)||{},info=e.id?raceHorseInfo(e):{sex:'',age:null};
  return `<form data-form="entry" data-race="${r.id}" data-id="${e.id||''}"><div class="formgrid">${e.id?`<p>${esc(m.horseBy.get(e.horse_id)?.name)}</p>`:select('登録済みの馬を選ぶ','horse_id',[['','新しい馬を登録'],...raw.horses.map(h=>[h.id,`${h.name}${h.birth_date?' ('+h.birth_date+')':''} [${h.id.slice(0,6)}]`])],'')}${e.id?'':input('新しい馬の名前（既存馬を選んだ場合は不要）','name','','text','maxlength="120"')}${input('馬番','horse_number',e.horse_number,'number','min="1" max="18" required')}${input('枠番','gate_number',e.gate_number,'number','min="1" max="8"')}${input('騎手','jockey',e.jockey)}${select('性別','sex',[['','未登録'],'牡','牝','セ'],info.sex)}${input('レース時の年齢','age',info.age,'number','min="0" max="40"')}${select('予想印','mark',MARKS,p.mark||'無印')}<label class="full">予想メモ<textarea name="memo" rows="2" maxlength="2000">${esc(p.memo)}</textarea></label></div><button class="primary">${e.id?'出走馬・予想を保存':'出走馬を追加'}</button></form>`;
}
function ticketText(c){return m.comboHorses(c.id).map(e=>e.horse_number).join(' - ');}
const ticketMoney=value=>Number(value||0).toLocaleString('ja-JP')+'円';
const ticketNumbers=(numbers,separator=',')=>numbers.map(n=>esc(String(n).padStart(2,'0'))).join(separator===','?',<wbr>':separator);
function ticketReceipts(r,combinations){
  const groups=groupPurchasedTickets(m,combinations),weekday=['日','月','火','水','木','金','土'][new Date(r.race_date+'T00:00:00Z').getUTCDay()];
  return groups.map((group,index)=>{
    const selection=group.selection.kind==='combinations'?group.selection.lines.map(line=>`<div class="ticket-number-line"><strong>${ticketNumbers(line.numbers,'－')}</strong></div>`).join(''):group.selection.lines.map(line=>`<div class="ticket-number-line"><span>${esc(group.type==='ワイド'&&group.selection.kind==='axis'?(group.selection.lines.indexOf(line)+1)+'列目':line.label)}：</span><strong>${ticketNumbers(line.numbers)}</strong></div>`).join('');
    const units=group.wins.every(win=>win.unit!==null),winRows=group.wins.map(win=>`<div class="ticket-win"><strong>${ticketNumbers(win.numbers,'－')}</strong><strong>${ticketMoney(units?win.unit:win.payout)}</strong></div>`).join('');
    const row=(title,content,kind='')=>`<tr class="${kind}"><th scope="row">${title}</th><td>${content}</td></tr>`;
    return `<details class="ticket-slip" open><summary class="ticket-slip-header"><div class="ticket-heading"><span class="ticket-sequence">${String(index+1).padStart(3,'0')})</span><h3>${esc(r.venue)}${weekday?'（'+weekday+'）':''} ${r.race_number}R ${esc(group.type+group.formatLabel)}</h3><span class="ticket-chevron" aria-hidden="true">▴</span></div><div class="ticket-header-amounts"><span class="ticket-outcome ${group.outcome==='的中'?'ticket-hit':''}">${group.outcome}</span><span>購入金額：<strong>${ticketMoney(group.amount)}</strong></span><span>払戻金額：<strong class="${group.settled?'ticket-payout-value':''}">${group.settled?ticketMoney(group.payout):'未確定'}</strong></span></div></summary><div class="ticket-slip-body"><table class="ticket-slip-table" aria-label="${esc(group.type+group.formatLabel)}の購入内容"><tbody>${row('購入馬／組番',selection)}${row('購入金額',`${group.uniformAmount!==null?`<span>各 <strong>${ticketMoney(group.uniformAmount)}</strong> × ${group.combinations.length}点</span>`:''}<span class="ticket-purchase-total"><strong>計：${ticketMoney(group.amount)}</strong></span>`)}${group.wins.length?row(units?'払戻単価<small>（100円あたり）</small>':'的中した買い目の払戻金',winRows):''}${group.refund>0?row(group.settled?'返還金額':'返還金額（確定分）',`<strong>${ticketMoney(group.refund)}</strong>`):''}</tbody></table>${!group.settled?'<p class="ticket-note">未確定の買い目があります。金額を登録すると払戻金額が表示されます。</p>':''}<details class="ticket-edit"><summary>買い目ごとの内訳・編集（${group.combinations.length}点）</summary>${group.combinations.map(c=>`<article class="ticket-edit-row"><h4>${esc(group.type)} ${ticketNumbers(c.numbers,'－')} ／ ${ticketMoney(c.amount)}</h4>${ticketForm(r,c)}<p><button class="danger" data-archive="combination" data-id="${c.id}">この買い目を取り消す</button></p></article>`).join('')}</details></div></details>`;
  }).join('')||noRecords('購入馬券はまだありません。');
}
function ticketForm(r,c){
  if(c)return `<form data-form="ticket" data-race="${r.id}" data-id="${c.id}"><div class="formgrid">${select('券種','ticket_type',TYPES,m.tickets.get(c.ticket_id)?.ticket_type)}${input('馬番（着順指定は順番どおり）','numbers',ticketText(c),'text','required')}${input('購入金額（円）','amount',c.amount,'number','min="100" step="100" required')}${input('払戻金（円・受取総額）','payout',c.payout??0,'number','min="0" required')}${input('返還金（円）','refund',c.refund??0,'number','min="0" required')}</div><button class="primary">買い目を保存</button></form>`;
  return `<form data-form="ticket" data-race="${r.id}" data-request="${crypto.randomUUID()}"><div class="formgrid">${select('券種','ticket_type',TYPES,'単勝')}${select('買い方','purchase_format',[['normal','通常（1点）'],['box','ボックス'],['formation','フォーメーション'],['axis1','軸1頭流し（着順なし）'],['axis2','軸2頭流し（3連複）']],'normal')}${input('1点あたりの購入額（円）','amount',100,'number','min="100" step="100" required')}<label class="full">馬番（同じ組の馬番はカンマ区切り）<textarea name="groups" rows="3" required placeholder="通常・ボックス：3,8,12&#10;流し：軸の馬番を1行目、相手を2行目&#10;フォーメーション：各列を1行ずつ"></textarea></label></div><p class="note">馬単・3連単の流しはフォーメーションで各着順を指定してください。枠連は対象外です。購入額は各買い目に同額で登録します。</p><div class="actions"><button type="button" data-ticket-preview>点数と合計を確認</button><button class="primary">購入馬券を登録</button></div><p data-ticket-summary role="status"></p></form>`;
}
function expandedTicket(form){const f=new FormData(form);return expandBets(f.get('ticket_type'),f.get('purchase_format'),String(f.get('groups')||'').normalize('NFKC').split(/\r?\n/).map(s=>s.trim()).filter(Boolean),f.get('amount'));}
function raceDetail(id){
  const r=m.raceBy.get(id);if(!r)return `<h1>レースが見つかりません</h1><a href="#races">履歴へ戻る</a>`;
  const entries=m.entries.filter(e=>e.race_id===id).sort((a,b)=>a.horse_number-b.horse_number),cs=m.combos.filter(c=>c.race_id===id),s=m.sums(r);
  const deletedEntries=raw.race_entries.filter(e=>e.race_id===id&&e.deleted_at),deletedCombos=raw.ticket_combinations.filter(c=>c.race_id===id&&c.deleted_at);
  return `<a href="#races">← レース履歴</a><p class="eyebrow">${r.race_date} ${esc(r.venue)} ${r.race_number}R</p><h1>${esc(r.name)} ${r.grade?badge(r.grade):''}</h1><div class="statusline"><span>${esc([r.surface,r.distance&&r.distance+'m',r.weather,r.track_condition].filter(Boolean).join(' / '))}</span>${badge(r.finalized?'結果登録済み（1〜3着・購入馬）':'未確定',r.finalized)}</div><section class="race-overview"><div class="grid race-metrics">${[['購入',yen(s.amount)],['払戻',s.done?yen(s.payout):'—'],['返還',s.done?yen(s.refund):'—'],['収支',s.done?net(s.net):'未確定'],['回収率',s.done?pct(s.payout+s.refund,s.amount):'—']].map(([k,v])=>`<div class="metric"><small>${k}</small><strong>${v}</strong></div>`).join('')}</div><details><summary>レース情報を編集</summary>${raceForm(r)}</details></section><section><div class="between"><h2>出走馬・予想</h2>${r.finalized?'':`<a href="#roster?race=${r.id}">出馬表をまとめて登録 →</a>`}</div><p class="note">印は選び直すと自動保存されます。結果登録後も変更できます。</p><div class="runner-list"><table class="runner-table" aria-label="出走馬・予想"><colgroup><col class="runner-mark-col"><col class="runner-number-col"><col><col class="runner-market-col"><col class="runner-result-col"></colgroup><thead><tr><th>印</th><th>馬番<br>枠</th><th>馬名 / 騎手 / 性齢</th><th>人気<br>単勝</th><th>着順</th></tr></thead><tbody>${entries.map(e=>`<tr class="${m.selected.has(e.id)?'selected':''}"><td>${predictionMarkControl(e)}</td><td><strong>${e.horse_number}</strong><small>枠${e.gate_number||'—'}</small></td><td class="runner-name">${link('horse',e.horse_id,m.horseBy.get(e.horse_id)?.name)} ${m.selected.has(e.id)?badge('購入',true):''}<small>${esc(e.jockey||'騎手未登録')} · ${esc(sexAgeLabel(raceHorseInfo(e)))}</small></td><td class="runner-market"><strong>${e.popularity?e.popularity+'人気':'—'}</strong><small>${e.odds===null||e.odds===undefined?'—':Number(e.odds).toLocaleString('ja-JP',{maximumFractionDigits:3})+'倍'}</small></td><td class="runner-result"><span>${e.finish_position?e.finish_position+'着':STATUSES[e.status]||'—'}</span><button class="runner-edit" data-edit-entry="${e.id}" aria-label="${e.horse_number}番の出走情報を編集">編集</button></td></tr>`).join('')}</tbody></table></div>${entries.length?'':noRecords('出馬表のURLから取得するか、文字貼り付け・手入力で出走馬を追加してください。')}<div id="entry-editor"></div>${r.finalized?'<p class="note">出走馬を追加する場合は、結果確定を解除してください。</p>':`<details><summary>＋ 出走馬を追加</summary><p class="note">同じ馬を別レースでも選ぶ場合は「登録済みの馬」から選択してください。同名馬を自動で結合しません。</p>${entryForm(r)}</details>`}</section><section><h2>購入馬券</h2>${ticketReceipts(r,cs)}${!canRecordTickets(r)?'<p class="note">追加購入を登録するときは、結果登録で「結果確定」のチェックを外して保存してください。</p>':`<details><summary>＋ 買い目を登録</summary>${r.finalized?'<p class="note">登録済みの着順を保持して馬券を追加できます。払戻金は結果編集から入力してください。</p>':''}<p class="note">ボックス・流し・フォーメーションをまとめて登録できます。同じ買い目の追加購入も別記録として保存されます。</p>${ticketForm(r)}</details>`}</section><section class="result-section"><details ${r.finalized?'':'open'}><summary>結果を手入力・編集</summary>${resultForm(r,entries,cs)}</details></section><section><details><summary>取消済みの出走馬・買い目（${deletedEntries.length+deletedCombos.length}件）</summary>${deletedEntries.map(e=>`<div class="row between"><span>${e.horse_number} ${esc(m.horseBy.get(e.horse_id)?.name)}</span><button data-restore="entry" data-id="${e.id}">復元</button></div>`).join('')}${deletedCombos.map(c=>`<div class="row between"><span>${esc(raw.tickets.find(t=>t.id===c.ticket_id)?.ticket_type)} ${raw.ticket_horses.filter(h=>h.combination_id===c.id).sort((a,b)=>a.position-b.position).map(h=>raw.race_entries.find(e=>e.id===h.entry_id)?.horse_number).join('-')} / ${yen(c.amount)}</span><button data-restore="combination" data-id="${c.id}">復元</button></div>`).join('')}</details><details><summary class="negative">レースの取消</summary><p class="muted">関連する記録も表示・集計の対象から外れます。履歴画面から復元できます。</p><button class="danger" data-archive="race" data-id="${r.id}">このレースを取り消す</button></details></section>`;
}
function resultForm(r,entries,cs){
  const chosen=entries.filter(e=>m.selected.has(e.id));
  return `<form data-form="results" data-race="${r.id}"><h3>1〜3着の馬番</h3><p class="muted">同着はカンマ区切り。例：1着に2頭なら、2着は空欄にして3着を入力します。</p><div class="grid">${[1,2,3].map(rank=>input(rank+'着の馬番','top-'+rank,entries.filter(e=>e.status==='finished'&&e.finish_position===rank).map(e=>e.horse_number).join(','),'text','inputmode="numeric"')).join('')}</div><h3>購入した馬の着順（${chosen.length}頭）</h3>${chosen.length?`<div class="tablewrap"><table><thead><tr><th>購入馬</th><th>着順</th><th>状態</th></tr></thead><tbody>${chosen.map(e=>`<tr data-result-entry="${e.id}" data-number="${e.horse_number}"><td>${e.horse_number} ${esc(m.horseBy.get(e.horse_id)?.name)}</td><td><input name="finish-${e.id}" type="number" min="1" max="18" value="${e.finish_position||''}" aria-label="${e.horse_number}番の着順"></td><td><select name="status-${e.id}" aria-label="${e.horse_number}番の状態">${options(Object.entries(STATUSES),e.status)}</select></td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">購入馬券を登録すると、購入した馬だけがここに並びます。</p>'}<p class="note">1〜3着に入力した購入馬は自動で反映します。それ以外は着順を入力するか、取消・中止等を選んでください。ほかの出走馬の着順は不要です。</p>${cs.length?`<label class="checklabel"><input name="record_money" type="checkbox">払戻金・返還金も入力する（任意）</label><div data-money-fields hidden><p class="note">配当ではなく、買い目ごとに実際に受け取った総額を入力。不的中は0円、返還なしは0円です。チェックしない場合、登録済みの金額は保持します。</p><div class="tablewrap"><table><thead><tr><th>買い目 / 購入額</th><th>払戻総額（円）</th><th>返還金（円）</th></tr></thead><tbody>${cs.map(c=>`<tr><td>${esc(m.tickets.get(c.ticket_id)?.ticket_type)} ${ticketText(c)}<br><small>${yen(c.amount)}</small></td><td><input class="money" name="payout-${c.id}" type="number" min="0" value="${c.payout??0}" aria-label="${esc(ticketText(c))}の払戻金"></td><td><input class="money" name="refund-${c.id}" type="number" min="0" max="${c.amount}" value="${c.refund??0}" aria-label="${esc(ticketText(c))}の返還金"></td></tr>`).join('')}</tbody></table></div></div>`:''}<label class="checklabel"><input name="finalized" type="checkbox" checked>結果登録済みとして集計する</label><p class="note">未完成で保存するときはチェックを外してください。着順から払戻金を推測しません。払戻未登録の馬券は収支集計に入りません。</p><button class="primary">結果を保存</button></form>`;
}
function syncTopResults(form){
  if(!form)return;const ranks=new Map();try{for(const rank of [1,2,3])for(const n of parseTopNumbers(form.elements['top-'+rank].value))ranks.set(n,rank);}catch{return;}
  for(const row of form.querySelectorAll('[data-result-entry]')){const finish=row.querySelector('input'),state=row.querySelector('select'),rank=ranks.get(Number(row.dataset.number));
    if(rank){finish.value=rank;finish.readOnly=true;state.value='finished';state.disabled=true;row.dataset.auto='true';}
    else{if(row.dataset.auto){finish.value='';state.value='pending';delete row.dataset.auto;}finish.readOnly=false;state.disabled=false;}
  }
}
function horseDetail(id,params){
  const horse=m.horseBy.get(id);if(!horse)return `<h1>馬が見つかりません</h1><a href="#horses">マイホースへ</a>`;
  const h=m.horseStats(horse),all=params.get('tab')==='all',history=all?h.all:h.entries;
  const jockeys=[...new Set(h.entries.map(e=>e.jockey).filter(Boolean))];const url=safeUrl(h.external_url);
  return `<a href="#horses">← マイホース</a><section class="profilehero">${photo(h)}<div><p class="eyebrow">MY HORSE PROFILE</p><h1>${esc(h.name)}</h1><small>${esc(sexAgeLabel(currentHorseInfo(h)))}（${japanYear()}年時点）${h.birth_date?' / '+esc(h.birth_date):''}</small></div></section><section><h2>自分との関わり</h2><div class="grid">${[['選択回数',`${h.n}回`],['本命（予想全体）',`${h.best}回`],['勝率',pct(h.w,h.d)],['連対率',pct(h.top2,h.d)],['複勝率',pct(h.top3,h.d)],['確定した選択',`${h.d}走`]].map(([k,v])=>`<div class="metric"><small>${k}</small><strong>${v}</strong></div>`).join('')}</div>${h.first?`<p><small>初めて選んだレース</small><br>${link('race',h.first.race_id,`${m.raceBy.get(h.first.race_id).race_date} ${m.raceBy.get(h.first.race_id).name}`)}</p>`:''}<p>${Object.entries(h.marks).map(([k,v])=>badge(`${k} ${v}回`,true)).join(' ')||'予想印の記録はありません。'}</p><small>予想印は未購入も含みます。勝率などの分母は確定した選択のみ（取消・除外を除く）。</small></section><section><h2>プロフィール</h2><dl class="profiledl">${[['性別',currentHorseInfo(h).sex||'未登録'],['年齢',currentHorseInfo(h).age===null?'未登録':currentHorseInfo(h).age+'歳（'+japanYear()+'年）'],['父',h.sire],['母',h.dam],['母父',h.damsire],['調教師',h.trainer],['所属',h.affiliation],['選択時の騎手',jockeys.join('・')]].map(([k,v])=>`<dt>${k}</dt><dd>${esc(v||'—')}</dd>`).join('')}</dl>${url?`<p><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">外部の馬情報を開く ↗</a></p>`:''}<details><summary>プロフィールを編集</summary>${horseForm(h)}</details></section><section><h2>レースの記録</h2><div class="tabs"><a href="#horse/${id}" class="${!all?'positive':''}">自分の選択履歴（${h.n}）</a><a href="#horse/${id}?tab=all" class="${all?'positive':''}">登録済み戦績（${h.all.length}）</a></div>${all?'<p class="note">このアプリに登録した出走のみです。競走馬の全戦績を自動取得したものではありません。</p>':''}${history.map(e=>{
    const r=m.raceBy.get(e.race_id);
    return `<article class="row ${m.selected.has(e.id)?'selected':''}"><small>${r.race_date} ${esc(r.venue)} ${esc(r.grade||'')} ${esc(r.surface||'')} ${r.distance?r.distance+'m':''}</small><h3>${link('race',r.id,r.name)}</h3><p>${badge(m.predictionBy.get(e.id)?.mark||'無印')} ${m.selected.has(e.id)?badge('選んだレース',true):''} ${e.finish_position?e.finish_position+'着':STATUSES[e.status]} · ${esc(e.jockey||'騎手未登録')} · ${esc(sexAgeLabel(raceHorseInfo(e)))}（出走時） · ${e.popularity||'—'}人気 / ${e.odds??'—'}倍</p>${m.predictionBy.get(e.id)?.memo?`<p class="muted">${esc(m.predictionBy.get(e.id).memo)}</p>`:''}</article>`;
  }).join('')||noRecords()}</section>`;
}
function horseForm(h){return `<form data-form="horse" data-id="${h.id}"><div class="formgrid">${input('馬名','name',h.name,'text','required maxlength="120"')}${select('性別','sex',[['','未設定'],'牡','牝','セ',...(h.sex?[[h.sex,h.sex]]:[])],h.sex)}${input('生年月日（分かる場合）','birth_date',h.birth_date,'date')}${input('生年（誕生日が不明なら西暦）','birth_year',h.birth_year,'number','min="1800" max="2300"')}${['sire','dam','damsire','trainer','affiliation'].map((k,i)=>input(['父','母','母父','調教師','所属'][i],k,h[k])).join('')}${input('写真URL（利用許諾のあるHTTPS画像）','photo_url',h.photo_url,'url')}${input('外部情報URL（HTTPS）','external_url',h.external_url,'url')}</div><button class="primary">プロフィールを保存</button></form>`;}
const rankingLabels={horse:'馬別',jockey:'騎手別',month:'月別',venue:'競馬場別',ticket:'券種別'};
function rankingUrl(kind,metric,period='',minimum=1){const q=new URLSearchParams({view:'all',kind,metric,minimum:String(minimum)});if(period)q.set('period',period);return '#ranking?'+q;}
function rankingHomeUrl(period='',minimum=1){const q=new URLSearchParams();if(period)q.set('period',period);if(minimum>1)q.set('minimum',String(minimum));return '#ranking'+(q.size?'?'+q:'');}
function jockeyUrl(name,period='',all=false){const q=new URLSearchParams();if(period)q.set('period',period);if(all)q.set('tab','all');return '#jockey/'+encodeURIComponent(jockeyKey(name))+(q.size?'?'+q:'');}
function rankingName(row,period=''){return row.kind==='jockey'?'<a class="link" href="'+esc(jockeyUrl(row.name,period))+'">'+esc(row.name)+'</a>':row.id?link('horse',row.id,row.name):'<strong>'+esc(row.name)+'</strong>';}
function rankingSummaries(period,minimum){
  const counts=rankingOverview(m,period,minimum,'count'),returns=rankingOverview(m,period,minimum,'roi');
  const cards=[['horse','count','馬別・購入回数'],['horse','roi','馬別・回収率'],['jockey','count','騎手別・購入回数'],['jockey','roi','騎手別・回収率'],['month','net','月別'],['venue','net','競馬場別']];
  return '<div class="ranking-summaries">'+cards.map(([kind,metric,title])=>{
    const financial=kind==='month'||kind==='venue',rows=(metric==='roi'?returns:counts)[kind];
    return '<section class="ranking-summary" aria-label="'+title+'の上位3件"><div class="ranking-card-title"><h2>'+title+'</h2><small>TOP 3</small></div>'+(rows.length?'<ol>'+rows.map((r,i)=>'<li class="ranking-top-row"><span class="ranking-position">'+(i+1)+'</span><div class="ranking-name">'+rankingName(r,period)+'<small>'+(financial?'確定 '+r.settled+'レース · 回収率 '+pct(r.payout+r.refund,r.amount):'1着 '+r.wins+'回 · 未的中で3着内 '+r.missedTop3+'回')+'</small></div><div class="ranking-value">'+(financial?net(r.net):metric==='roi'?pct(r.payout+r.refund,r.amount):'<strong>'+r.count+'<small>回</small></strong>')+'</div></li>').join('')+'</ol>':noRecords('集計対象の記録がありません。'))+'<a class="ranking-more" aria-label="'+title+'をすべて見る" href="'+esc(rankingUrl(kind,metric,period,minimum))+'">すべて見る →</a></section>';
  }).join('')+'</div>';
}
function rankingPersonRow(r,i,metric,period){
  const mainValue=metric==='roi'?pct(r.payout+r.refund,r.amount):metric==='rate'?pct(r.wins,r.finished):metric==='top3rate'?pct(r.top3,r.finished):metric==='best'?r.main+'回':metric==='count'?r.count+'回':metric==='wins'?r.wins+'回':metric==='missedTop3'?r.missedTop3+'回':r.top3+'回';
  const stats=[['購入',r.count+'回'],['回収率',pct(r.payout+r.refund,r.amount)],['1着',r.wins+'回'],['3着以内',r.top3+'回'],['未的中で3着内',r.missedTop3+'回'],['3着内率',pct(r.top3,r.finished)]];
  return '<article class="ranking-detail-row"><div class="between"><div class="ranking-row-name"><span class="ranking-position">'+(i+1)+'</span>'+rankingName(r,period)+'</div><strong class="positive ranking-detail-value">'+mainValue+'</strong></div><dl class="ranking-stats">'+stats.map(([label,v])=>'<div><dt>'+label+'</dt><dd>'+v+'</dd></div>').join('')+'</dl>'+(r.unsettledTop3?'<p class="ranking-pending">払戻未確定の3着内 '+r.unsettledTop3+'回（未的中の判定待ち）</p>':'')+'</article>';
}
function rankingMoneyRow(r,i,metric){
  const mainValue=metric==='rate'?pct(r.payout+r.refund,r.amount):metric==='count'?r.count+'レース':metric==='hits'?r.hits+'レース':net(r.net);
  return '<article class="ranking-detail-row"><div class="between"><div class="ranking-row-name"><span class="ranking-position">'+(i+1)+'</span><strong>'+esc(r.name)+'</strong></div><strong class="ranking-detail-value">'+mainValue+'</strong></div><dl class="ranking-stats">'+[['購入',yen(r.amount)],['払戻',yen(r.payout)],['返還',yen(r.refund)],['収支',yen(r.net)],['回収率',pct(r.payout+r.refund,r.amount)],['的中',r.hits+' / '+r.eligible+'レース']].map(([label,v])=>'<div><dt>'+label+'</dt><dd>'+v+'</dd></div>').join('')+'</dl><p class="ranking-pending">確定 '+r.settled+'レース'+(r.pending?' · 金額未確定 '+r.pending+'レース':'')+'</p></article>';
}
function rankingHelp(){return '<details class="ranking-help"><summary>集計の見方</summary><p>購入回数は馬の出走ごとに1回。同じ馬を複数の買い目で購入しても重複しません。1着・3着内は結果確定済みの出走を集計します。</p><p>馬・騎手の回収率は、その馬・騎手を含む買い目の（払戻＋返還）÷購入金額です。金額が確定したレースだけを使い、同じ対象内では買い目を重複集計しません。複数頭を含む馬券は各対象の買い目に含まれるため、馬別・騎手別の金額を合計しても全体収支とは一致しません。</p><p>「未的中で3着内」は、その馬を含む購入馬券に払戻がなく、3着以内に来た回数です。金額未確定・全額返還は含めません。</p><p>月・競馬場の収支は払戻＋返還−購入金額。最低対象数は、馬・騎手の回収率では金額確定の購入回数、勝率・3着内率では結果確定の出走数、月・競馬場の収支では金額確定レース数に適用します。</p></details>';}
function rankingPage(params){
  const kind=Object.hasOwn(rankingLabels,params.get('kind'))?params.get('kind'):'horse',financial=kind==='month'||kind==='venue',period=getPeriod(params),minimum=Math.max(1,Number(params.get('minimum'))||1),full=params.get('view')==='all'||params.has('kind');
  if(!full)return '<h1>ランキング</h1><section class="ranking-filters"><form data-filter="ranking"><div class="formgrid">'+periodFilter(period)+input('最低対象数','minimum',minimum,'number','min="1" max="100000"')+'</div><button class="primary">集計する</button></form><p class="ranking-pending">購入回数は1頭1レースにつき1回、回収率は金額確定分から集計します。「すべて見る」で4位以下も表示。期間と最低対象数も引き継ぎます。</p></section>'+rankingSummaries(period,minimum)+rankingHelp();
  const metrics=kind==='ticket'?[['count','購入買い目数'],['rate','回収率']]:financial?[['net','確定収支'],['rate','回収率'],['hits','的中レース数'],['count','購入レース数']]:[['count','購入回数'],['roi','回収率'],['top3','3着以内の回数'],['wins','1着の回数'],['missedTop3','未的中で3着内の回数'],['top3rate','3着内率'],['rate','勝率'],...(kind==='horse'?[['best','本命回数']]:[])];
  const metric=metrics.some(([v])=>v===params.get('metric'))?params.get('metric'):metrics[0][0],rows=recordRankings(m,kind,period,minimum,metric),metricLabel=metrics.find(([v])=>v===metric)[1];
  const details=rows.map((r,i)=>kind==='ticket'?'<article class="row between"><div><span class="ranking-position">'+(i+1)+'</span>'+esc(r.name)+'<p class="muted">'+r.count+'買い目 · 確定 '+r.settled+'買い目 / 購入 '+yen(r.denominator)+'</p></div><strong class="positive">'+(metric==='rate'?pct(r.numerator,r.denominator):r.count+'回')+'</strong></article>':financial?rankingMoneyRow(r,i,metric):rankingPersonRow(r,i,metric,period)).join('');
  return '<a href="'+esc(rankingHomeUrl(period,minimum))+'">← 上位3件のサマリ</a><h1>'+rankingLabels[kind]+'・'+metricLabel+'ランキング</h1><section class="ranking-filters"><form data-filter="ranking"><input type="hidden" name="view" value="all"><div class="filters">'+periodFilter(period)+input('最低対象数','minimum',minimum,'number','min="1" max="100000"')+select('詳しく見る','kind',Object.entries(rankingLabels),kind)+select('並べ替え','metric',metrics,metric)+'</div><button class="primary">集計する</button></form></section><section class="ranking-details"><h2>'+rankingLabels[kind]+'の一覧 <small>'+rows.length+'件</small></h2>'+(details||noRecords('指定の条件に合う記録はありません。'))+'</section>'+rankingHelp();
}
function jockeyDetail(name,params){
  const period=getPeriod(params),j=jockeyProfile(m,name,period);if(!j)return '<h1>騎手が見つかりません</h1><a href="#ranking">ランキングへ</a>';
  const all=params.get('tab')==='all',history=all?j.all:j.entries,formTarget='jockey/'+encodeURIComponent(j.name);
  return '<a href="'+esc(rankingUrl('jockey','count',period))+'">← 騎手別ランキング</a><h1>'+esc(j.name)+'</h1><section><form data-filter="'+esc(formTarget)+'">'+periodFilter(period)+(all?'<input type="hidden" name="tab" value="all">':'')+'<button class="primary">期間で絞り込む</button></form></section><section><h2>購入した騎乗の成績</h2><div class="grid">'+[['購入回数',j.count+'回'],['回収率',pct(j.payout+j.refund,j.amount)],['1着',j.wins+'回'],['3着以内',j.top3+'回'],['未的中で3着内',j.missedTop3+'回'],['3着内率',pct(j.top3,j.finished)]].map(([k,v])=>'<div class="metric"><small>'+k+'</small><strong>'+v+'</strong></div>').join('')+'</div><p class="ranking-pending">金額確定 '+j.settled+'走 · 金額未確定 '+j.pending+'走。回収率はこの騎手を含む買い目から集計します。</p><p>確定購入 '+yen(j.amount)+' · 払戻 '+yen(j.payout)+' · 返還 '+yen(j.refund)+'</p><a href="'+esc(rankingUrl('jockey','roi',period))+'">回収率ランキングを見る →</a></section><section><h2>レースの記録</h2><div class="tabs"><a href="'+esc(jockeyUrl(j.name,period))+'" '+(!all?'aria-current="page"':'')+'>購入した騎乗（'+j.entries.length+'）</a><a href="'+esc(jockeyUrl(j.name,period,true))+'" '+(all?'aria-current="page"':'')+'>登録済みの騎乗（'+j.all.length+'）</a></div>'+(all?'<p class="ranking-pending">このアプリに登録された出走だけを表示します。</p>':'')+(history.map(e=>{const r=m.raceBy.get(e.race_id),h=m.horseBy.get(e.horse_id),finish=r.finalized?(e.status==='finished'?e.finish_position+'着':STATUSES[e.status]):'結果未確定';return '<article class="row"><small>'+esc(r.race_date)+' '+esc(r.venue)+' '+r.race_number+'R</small><h3>'+link('race',r.id,r.name)+'</h3><p>'+e.horse_number+'番 '+(h?link('horse',h.id,h.name):'馬名未登録')+' · '+esc(finish)+' '+(m.selected.has(e.id)?badge('購入',true):'')+'</p></article>';}).join('')||noRecords('この期間の記録はありません。'))+'</section>'+rankingHelp();
}
function searchPage(params){
  const q=normalize(params.get('q'));let rs=[],hs=[];
  if(q){rs=m.races.filter(r=>[r.name,r.venue,r.race_date,...m.entries.filter(e=>e.race_id===r.id).map(e=>e.jockey)].some(x=>normalize(x).includes(q)));hs=m.horses.filter(h=>!h.is_provisional&&(normalize(h.name).includes(q)||h.all.some(e=>normalize(e.jockey).includes(q))));}
  return `<h1>記録を探す</h1><section><form data-filter="search">${input('馬名・騎手・レース名・競馬場・開催日','q',params.get('q'),'search','required autofocus')}<button class="primary">検索</button></form></section>${q?`<section><h2>競走馬（${hs.length}頭）</h2>${horseCards(hs)}</section><section><h2>レース（${rs.length}件）</h2>${raceCards(rs)}</section>`:noRecords('思い出の馬やレースを検索できます。')}`;
}
function render(){
  if(!ready||!m||!session)return;
  const {name,id,params}=route();
  if(name!=='roster')roster.leave();
  if(name!=='register')urlRegistration.reset();
  const pages={home,register,roster:()=>roster.render(params),search:()=>searchPage(params),races:()=>racesPage(params),horses:()=>horsesPage(params),race:()=>raceDetail(id),horse:()=>horseDetail(id,params),ranking:()=>rankingPage(params),jockey:()=>jockeyDetail(id,params)};
  app.innerHTML=(pages[name]||home)();document.title=`ZONO KEIBA — ${app.querySelector('h1')?.textContent||'収支と記録'}`;
  nav.hidden=false;tools.innerHTML='<button data-action="search" aria-label="検索">⌕ 検索</button><button data-action="reload" aria-label="最新の記録に更新">↻</button><button data-action="logout">ログアウト</button>';
  nav.innerHTML=[['home','⌂','ホーム'],['races','▤','レース履歴'],['register','＋','登録'],['ranking','♜','ランキング'],['horses','♞','マイホース']].map(([p,i,t])=>`<a href="#${p}" ${name===p||(name==='race'&&p==='races')||(name==='horse'&&p==='horses')||(name==='jockey'&&p==='ranking')?'class="active" aria-current="page"':''}><span class="navicon" aria-hidden="true">${i}</span>${t}</a>`).join('');
  syncTopResults(app.querySelector('[data-form=results]'));
  app.querySelectorAll('img').forEach(img=>img.onerror=()=>{const el=document.createElement('div');el.className='photo placeholder';el.textContent='♞';el.setAttribute('aria-label','写真を取得できません');img.replaceWith(el);});
}
async function confirmArchive(){
  const dialog=document.querySelector('#confirm-dialog');document.querySelector('#confirm-message').textContent='この記録を表示・集計から外します。取消済み一覧から復元できます。';
  dialog.returnValue='cancel';dialog.showModal();return new Promise(resolve=>dialog.addEventListener('close',()=>resolve(dialog.returnValue==='ok'),{once:true}));
}
async function submit(form){
  const f=formValues(form),id=form.dataset.id,raceId=form.dataset.race,type=form.dataset.form;
  if(type==='race'){
    const payload={race_date:f.get('race_date'),venue:f.get('venue'),race_number:integer(f.get('race_number'),1,12),name:f.get('name').trim(),grade:f.get('grade')||null,surface:f.get('surface')||null,distance:nullableNumber(f,'distance',100,10000),weather:f.get('weather').trim()||null,track_condition:f.get('track_condition').trim()||null};
    if(!payload.name)throw Error('レース名を入力してください');
    if(id)await query(db.from('races').update(payload).eq('id',id).select('id').single());
    else{const r=await query(db.from('races').insert(payload).select().single());location.hash=`race/${r.id}`;}
  }
  if(type==='entry')await query(db.rpc('save_keiba_entry_v5',{p_race:raceId,p_entry:id||null,p_horse:f.get('horse_id')||null,p_name:f.get('name')||'',p_number:integer(f.get('horse_number'),1,18),p_mark:f.get('mark'),p_memo:f.get('memo'),p_gate:nullableNumber(f,'gate_number',1,8),p_jockey:f.get('jockey'),p_age:nullableNumber(f,'age',0,40),p_sex:f.get('sex')||null}));
  if(type==='ticket'){
    if(id){const ticket=validateTicket(f.get('ticket_type'),f.get('numbers'),f.get('amount'),m.entries.filter(e=>e.race_id===raceId));await query(db.rpc('replace_keiba_combination_v2',{p_id:id,p_type:f.get('ticket_type'),p_entries:ticket.ids,p_amount:ticket.amount,p_payout:integer(f.get('payout')),p_refund:integer(f.get('refund'),0,ticket.amount)}));}
    else{const items=expandedTicket(form),entries=m.entries.filter(e=>e.race_id===raceId),combinations=items.map(t=>({entry_ids:validateTicket(t.type,t.numbers,t.amount,entries).ids,amount:t.amount}));await query(db.rpc('add_keiba_tickets_v4',{p_request:form.dataset.request,p_race:raceId,p_type:f.get('ticket_type'),p_format:f.get('purchase_format'),p_combinations:combinations}));}
  }
  if(type==='results'){
    const top=Object.fromEntries([1,2,3].map(rank=>[rank,f.get('top-'+rank)])),selected=[...form.querySelectorAll('[data-result-entry]')].map(row=>({id:row.dataset.resultEntry,status:row.querySelector('select').value,finish_position:nullableNumber(f,'finish-'+row.dataset.resultEntry,1,18)}));
    const result=validatePartialResults(top,selected,m.entries.filter(e=>e.race_id===raceId),f.has('finalized'));
    const cs=f.has('record_money')?m.combos.filter(c=>c.race_id===raceId).map(c=>{if(String(f.get('payout-'+c.id)||'').trim()===''||String(f.get('refund-'+c.id)||'').trim()==='')throw Error('払戻金・返還金は、未受取の場合も0円と入力してください');return {id:c.id,payout:integer(f.get('payout-'+c.id)),refund:integer(f.get('refund-'+c.id),0,c.amount)};}):null;
    await query(db.rpc('save_keiba_results_v4',{p_race:raceId,p_top:result.top,p_selected:result.selected,p_combinations:cs,p_finalize:f.has('finalized')}));
  }
  if(type==='horse'){
    const payload={};for(const k of ['name','sex','birth_date','sire','dam','damsire','trainer','affiliation','photo_url','external_url'])payload[k]=String(f.get(k)||'').trim()||null;
    if(!payload.name)throw Error('馬名を入力してください');
    payload.birth_year=nullableNumber(f,'birth_year',1800,2300);if(payload.birth_year!==null&&payload.birth_date&&Number(payload.birth_date.slice(0,4))!==payload.birth_year)throw Error('生年月日と生年の西暦を合わせてください');
    for(const k of ['photo_url','external_url'])if(payload[k]&&!safeUrl(payload[k]))throw Error('画像・外部情報にはHTTPSのURLを入力してください');
    await query(db.from('horses').update(payload).eq('id',id).select('id').single());
  }
}
document.addEventListener('submit',e=>{
  const form=e.target;if(form.hasAttribute('data-url-register')){e.preventDefault();void urlRegistration.read();}
  else if(form.dataset.filter){e.preventDefault();navigateFilters(form,form.dataset.filter);}
  else if(form.hasAttribute('data-roster-form')){e.preventDefault();roster.save().catch(err=>message(explain(err),true));}
  else if(form.dataset.form){e.preventDefault();run(()=>submit(form));}
});
document.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b||busy)return;
  if(roster.click(b))return;
  if(urlRegistration.click(b))return;
  if(b.dataset.ticketPreview!==undefined){try{const form=b.closest('form'),items=expandedTicket(form);form.querySelector('[data-ticket-summary]').textContent=items.length+'点 / 購入合計 '+yen(items.reduce((s,t)=>s+t.amount,0))+'：'+items.map(t=>t.numbers).join(' / ');}catch(err){message(explain(err),true);}return;}
  if(b.dataset.action==='search')goto('search');
  if(b.dataset.action==='memory'){memoryId=null;render();}
  if(b.dataset.action==='reload')run(async()=>{},'最新の記録に更新しました。',false);
  if(b.dataset.action==='refresh-recorded')void refreshRecordedRaces();
  if(b.dataset.action==='logout'){
    try{await query(db.auth.signOut({scope:'local'}));reset();login();message('ログアウトしました。');}catch(e){message(explain(e),true);}
  }
  if(b.dataset.editEntry){const entry=m.entryBy.get(b.dataset.editEntry),holder=document.querySelector('#entry-editor');holder.innerHTML=`<section><h3>出走馬・予想を編集</h3>${entryForm(m.raceBy.get(entry.race_id),entry)}<p><button class="danger" data-archive="entry" data-id="${entry.id}">この出走馬を取り消す</button></p></section>`;holder.scrollIntoView({behavior:'smooth',block:'center'});}
  if(b.dataset.archive&&await confirmArchive())run(async()=>{await query(db.rpc('archive_keiba_v2',{p_kind:b.dataset.archive,p_id:b.dataset.id,p_archive:true}));if(b.dataset.archive==='race')location.hash='races';},'取り消しました。取消済み一覧から復元できます。');
  if(b.dataset.restore)run(()=>query(db.rpc('archive_keiba_v2',{p_kind:b.dataset.restore,p_id:b.dataset.id,p_archive:false})),'復元しました。');
});
document.addEventListener('input',e=>{urlRegistration.change(e);roster.change(e);if(e.target.name?.startsWith('top-'))syncTopResults(e.target.closest('form'));if(e.target.name?.startsWith('finish-')){const state=e.target.closest('tr').querySelector('select');state.value=e.target.value?'finished':'pending';}});
document.addEventListener('change',e=>{urlRegistration.change(e);if(e.target.dataset.entryMark){void changePredictionMark(e.target);return;}roster.change(e);if(e.target.name?.startsWith('status-')&&e.target.value!=='finished')e.target.closest('tr').querySelector('input').value='';if(e.target.name==='record_money'){const block=e.target.closest('form').querySelector('[data-money-fields]');block.hidden=!e.target.checked;block.querySelectorAll('input').forEach(i=>i.required=e.target.checked);}});
function showPageTop(){app.focus({preventScroll:true});window.scrollTo(0,0);}
if(window.history&&'scrollRestoration' in window.history)window.history.scrollRestoration='manual';
window.addEventListener('hashchange',()=>{if(busy)return;message('');render();showPageTop();});
window.addEventListener('pageshow',event=>{if(!event.persisted)window.scrollTo(0,0);});
window.addEventListener('offline',()=>message('オフラインです。保存にはインターネット接続が必要です。',true));
function reset(){roster.reset();urlRegistration.reset();syncStatus=null;refreshReport=[];ready=false;session=null;raw={};m=null;memoryId=null;++loadGeneration;nav.hidden=true;nav.innerHTML='';tools.innerHTML='';}
function login(){
  nav.hidden=true;tools.innerHTML='';app.innerHTML='<section class="login"><p class="eyebrow">PRIVATE RACING ARCHIVE</p><h1>おかえりなさい。</h1><p class="muted">レースと収支の記録を確認できます。</p><form id="login">'+input('メールアドレス','email','','email','required autocomplete="username"')+input('パスワード','password','','password','required autocomplete="current-password"')+'<button class="primary">ログイン</button></form></section>';
  document.querySelector('#login').onsubmit=async e=>{
    e.preventDefault();if(busy)return;busy=true;const b=e.target.querySelector('button');b.disabled=true;message('');
    try{const f=new FormData(e.target);await query(db.auth.signInWithPassword({email:f.get('email'),password:f.get('password')}));busy=false;await start();}
    catch(e){message(/invalid login/i.test(e.message)?'メールアドレスまたはパスワードを確認してください。':explain(e),true);}
    finally{busy=false;b.disabled=false;}
  };
}
async function start(){
  try{
    const result=await db.auth.getSession();if(result.error)throw result.error;session=result.data.session;if(!session){reset();return login();}
    app.innerHTML='<p class="empty">記録を読み込み中…</p>';
    const owners=await query(db.from('app_owner').select('user_id'));
    if(!owners.some(o=>o.user_id===session.user.id)){await db.auth.signOut({scope:'local'});reset();login();throw Error('このアカウントにはアクセス権限がありません。');}
    await load();ready=true;render();showPageTop();
  }catch(e){message(explain(e),true);if(session){app.innerHTML='<section><h1>記録を取得できませんでした</h1><p>通信状態を確認して再試行してください。</p><button id="retry">再試行</button></section>';document.querySelector('#retry').onclick=start;tools.innerHTML='<button data-action="logout">ログアウト</button>';}else login();}
}
db.auth.onAuthStateChange(event=>{if(event==='SIGNED_OUT'){reset();login();} });
start();
if('serviceWorker' in navigator)navigator.serviceWorker.register('./sw.js').catch(()=>{});
