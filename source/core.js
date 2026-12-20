export const VENUES = ['札幌','函館','福島','新潟','東京','中山','中京','京都','阪神','小倉'];
export const MARKS = ['無印','◎','○','▲','△','☆','消'];
export const TYPES = ['単勝','複勝','馬連','ワイド','馬単','3連複','3連単'];
export const STATUSES = {pending:'着順未登録',finished:'完走',scratched:'取消',excluded:'除外',dnf:'中止',disqualified:'失格'};
export const yen = n => '¥' + Number(n || 0).toLocaleString('ja-JP');
export const pct = (a,b) => b > 0 ? (100*a/b).toFixed(1)+'%' : '—';
export const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const normalize = s => String(s ?? '').normalize('NFKC').toLocaleLowerCase('ja-JP').trim();
export const active = rows => (rows || []).filter(x=>!x.deleted_at);
export function integer(value,min=0,max=2147483647) {
  if(String(value ?? '').trim()==='' || !Number.isSafeInteger(Number(value)) || Number(value)<min || Number(value)>max) throw Error('整数の入力範囲を確認してください');
  return Number(value);
}
export function validateTicket(type,numbers,amount,entries) {
  const ns = normalize(numbers).split(/[,、\s-]+/).filter(Boolean).map(n=>integer(n,1,18));
  const count = ['単勝','複勝'].includes(type)?1:type.startsWith('3')?3:2;
  if(!TYPES.includes(type)||ns.length!==count||new Set(ns).size!==count) throw Error('券種に合った馬番を重複なく入力してください');
  const ids=ns.map(n=>entries.find(e=>e.horse_number===n && !e.deleted_at)?.id);
  if(ids.some(x=>!x)) throw Error('買い目の馬番を先に出走馬へ登録してください');
  const value=integer(amount,100);
  if(value%100) throw Error('購入金額は100円単位です');
  return {ids,amount:value};
}
export function model(raw) {
  const d={}; for(const t of ['horses','races','race_entries','predictions','tickets','ticket_combinations','ticket_horses']) d[t]=raw[t]||[];
  const races=active(d.races).sort((a,b)=>b.race_date.localeCompare(a.race_date)||b.race_number-a.race_number);
  const raceBy=new Map(races.map(r=>[r.id,r]));
  const tickets=new Map(active(d.tickets).map(t=>[t.id,t]));
  const combos=active(d.ticket_combinations).filter(c=>raceBy.has(c.race_id)&&tickets.has(c.ticket_id));
  const comboBy=new Map(combos.map(c=>[c.id,c]));
  const entries=active(d.race_entries).filter(e=>raceBy.has(e.race_id));
  const entryBy=new Map(entries.map(e=>[e.id,e]));
  const horseBy=new Map(d.horses.map(h=>[h.id,h]));
  const predictionBy=new Map(d.predictions.map(p=>[p.entry_id,p]));
  const links=d.ticket_horses.filter(h=>comboBy.has(h.combination_id)&&entryBy.has(h.entry_id));
  const selected=new Set(links.map(h=>h.entry_id));
  const comboHorses=id=>links.filter(h=>h.combination_id===id).sort((a,b)=>a.position-b.position).map(h=>entryBy.get(h.entry_id));
  const sums=r=>{
    const cs=combos.filter(c=>c.race_id===r.id);
    const sum=k=>cs.reduce((s,c)=>s+Number(c[k]||0),0);
    const amount=sum('amount'),payout=sum('payout'),refund=sum('refund');
    const done=Boolean((r.finalized||r.financial_finalized)&&cs.length&&cs.every(c=>c.finalized));
    return {amount,payout,refund,net:payout+refund-amount,done,hit:done&&payout>0,eligible:done&&amount>refund,count:cs.length};
  };
  const finished=e=>Boolean(raceBy.get(e.race_id)?.finalized && !['pending','scratched','excluded'].includes(e.status));
  const horseStats=(h,period='')=>{
    const all=entries.filter(e=>e.horse_id===h.id&&raceBy.get(e.race_id).race_date.startsWith(period));
    const chosen=all.filter(e=>selected.has(e.id));
    const done=chosen.filter(finished);
    const marks={}; for(const e of all) {const p=predictionBy.get(e.id); if(p) marks[p.mark]=(marks[p.mark]||0)+1;}
    return {...h,entries:chosen,all,marks,n:chosen.length,best:marks['◎']||0,d:done.length,w:done.filter(e=>e.status==='finished'&&e.finish_position===1).length,top2:done.filter(e=>e.status==='finished'&&e.finish_position>0&&e.finish_position<=2).length,top3:done.filter(e=>e.status==='finished'&&e.finish_position>0&&e.finish_position<=3).length,first:chosen.at(-1),last:chosen[0]};
  };
  // One horse contributes at most once per race, even when bought in several combinations.
  entries.sort((a,b)=>raceBy.get(b.race_id).race_date.localeCompare(raceBy.get(a.race_id).race_date)||raceBy.get(b.race_id).race_number-raceBy.get(a.race_id).race_number);
  const horses=d.horses.map(h=>horseStats(h));
  return {d,races,raceBy,tickets,combos,comboBy,entries,entryBy,horseBy,predictionBy,links,selected,comboHorses,sums,finished,horseStats,horses};
}
export function totals(m,period='') {
  const races=m.races.filter(r=>r.race_date.startsWith(period));
  const settled=races.filter(r=>m.sums(r).done);
  const ss=settled.map(m.sums),sum=k=>ss.reduce((s,x)=>s+x[k],0);
  let balance=0;
  const trend=[...settled].reverse().map(r=>({race:r,balance:balance+=m.sums(r).net}));
  const best=[...settled].sort((a,b)=>m.sums(b).payout-m.sums(a).payout)[0];
  return {amount:sum('amount'),payout:sum('payout'),refund:sum('refund'),net:sum('net'),hits:ss.filter(s=>s.hit&&s.eligible).length,denominator:ss.filter(s=>s.eligible).length,purchased:races.filter(r=>m.sums(r).count).length,pending:races.filter(r=>m.sums(r).count&&!m.sums(r).done).length,trend,best:best&&m.sums(best).payout>0?best:null};
}
export function rankings(m,kind,period='',minimum=1,metric='count') {
  let rows=[];
  if(kind==='horse') rows=m.horses.filter(h=>!h.is_provisional).map(h=>m.horseStats(h,period)).filter(h=>h.n||h.best).map(h=>({id:h.id,name:h.name,count:metric==='best'?h.best:h.n,denominator:h.d,numerator:h.w}));
  if(kind==='jockey') {
    const map=new Map();
    for(const e of m.entries.filter(e=>m.selected.has(e.id)&&e.jockey?.trim()&&m.raceBy.get(e.race_id).race_date.startsWith(period))) {
      const name=e.jockey.trim(),row=map.get(name)||{name,count:0,denominator:0,numerator:0}; row.count++;
      if(m.finished(e)){row.denominator++;if(e.status==='finished'&&e.finish_position===1)row.numerator++;} map.set(name,row);
    } rows=[...map.values()];
  }
  if(kind==='ticket') {
    const map=new Map();
    for(const c of m.combos.filter(c=>m.raceBy.get(c.race_id).race_date.startsWith(period))) {
      const name=m.tickets.get(c.ticket_id).ticket_type,row=map.get(name)||{name,count:0,denominator:0,numerator:0,settled:0}; row.count++;
      if(m.sums(m.raceBy.get(c.race_id)).done){row.denominator+=c.amount;row.numerator+=c.payout+c.refund;row.settled++;} map.set(name,row);
    } rows=[...map.values()];
  }
  const rate=metric==='rate';
  return rows.filter(r=>(rate?(kind==='ticket'?r.settled:r.denominator):r.count)>=minimum).sort((a,b)=>rate?(b.numerator/b.denominator-a.numerator/a.denominator)||(b.count-a.count)||a.name.localeCompare(b.name,'ja'):b.count-a.count||a.name.localeCompare(b.name,'ja'));
}

export const jockeyKey = name => String(name||'').normalize('NFKC').replace(/[\s　]+/g,'');
function personRanking(kind,key,name){return {kind,key,id:kind==='horse'?key:null,name,count:0,finished:0,wins:0,top3:0,missedTop3:0,unsettledTop3:0,main:0,settled:0,pending:0,amount:0,payout:0,refund:0,net:0};}
// Rankings count each purchased runner once per race, across all ticket combinations.
export function recordRankings(m,kind,period='',minimum=1,metric=kind==='month'||kind==='venue'?'net':'count') {
  minimum=Math.max(1,Number(minimum)||1);
  const financial=kind==='month'||kind==='venue',states=new Map(),state=r=>{if(!states.has(r.id))states.set(r.id,m.sums(r));return states.get(r.id);};
  const groups=new Map(),countedCombos=new Map();
  if(financial){
    for(const race of m.races){
      if(!race.race_date.startsWith(period))continue;
      const s=state(race);if(!s.count)continue;
      const key=kind==='month'?race.race_date.slice(0,7):race.venue,name=kind==='month'?key.slice(0,4)+'年'+Number(key.slice(5))+'月':key;
      const row=groups.get(key)||{key,name,count:0,settled:0,pending:0,amount:0,payout:0,refund:0,net:0,hits:0,eligible:0};
      row.count++;
      if(s.done){row.settled++;for(const k of ['amount','payout','refund','net'])row[k]+=s[k];if(s.eligible){row.eligible++;if(s.hit)row.hits++;}}else row.pending++;
      groups.set(key,row);
    }
  }else if(kind==='horse'||kind==='jockey'){
    const combosByEntry=new Map();
    for(const link of m.links){const combo=m.comboBy.get(link.combination_id),entry=m.entryBy.get(link.entry_id);if(combo.race_id!==entry.race_id)continue;let cs=combosByEntry.get(entry.id);if(!cs){cs=new Map();combosByEntry.set(entry.id,cs);}cs.set(combo.id,combo);}
    for(const entry of m.entries){
      const race=m.raceBy.get(entry.race_id),horse=m.horseBy.get(entry.horse_id);
      if(!race.race_date.startsWith(period)||!m.selected.has(entry.id)||kind==='horse'&&(!horse||horse.is_provisional))continue;
      const name=kind==='horse'?horse.name:jockeyKey(entry.jockey),key=kind==='horse'?horse.id:name;
      if(!name)continue;
      const row=groups.get(key)||personRanking(kind,key,name);row.count++;
      if(m.finished(entry)){
        row.finished++;
        if(entry.status==='finished'&&entry.finish_position>0&&entry.finish_position<=3){
          row.top3++;if(entry.finish_position===1)row.wins++;
          const cs=[...(combosByEntry.get(entry.id)?.values()||[])];
          if(!state(race).done)row.unsettledTop3++;
          else if(cs.some(c=>Number(c.amount)>Number(c.refund||0))&&!cs.some(c=>Number(c.payout)>0))row.missedTop3++;
        }
      }
      const purchased=[...(combosByEntry.get(entry.id)?.values()||[])];
      if(state(race).done&&purchased.length){
        row.settled++;
        const seen=countedCombos.get(key)||new Set();
        for(const c of purchased){if(seen.has(c.id))continue;seen.add(c.id);for(const k of ['amount','payout','refund'])row[k]+=Number(c[k]||0);}
        countedCombos.set(key,seen);row.net=row.payout+row.refund-row.amount;
      }else row.pending++;
      groups.set(key,row);
    }
    if(kind==='horse')for(const horse of m.horses){
      if(horse.is_provisional)continue;
      const main=m.horseStats(horse,period).best;
      if(main){const row=groups.get(horse.id)||personRanking('horse',horse.id,horse.name);row.main=main;groups.set(horse.id,row);}
    }
  }else return rankings(m,kind,period,minimum,metric);
  const ratio=r=>financial||metric==='roi'?(r.amount?(r.payout+r.refund)/r.amount:-1):(r.finished?(metric==='rate'?r.wins:r.top3)/r.finished:-1);
  const value=r=>metric==='rate'||metric==='top3rate'||metric==='roi'?ratio(r):metric==='best'?r.main:metric==='count'?r.count:metric==='wins'?r.wins:metric==='missedTop3'?r.missedTop3:metric==='hits'?r.hits:financial?r.net:r.top3;
  return [...groups.values()].filter(r=>(metric!=='roi'||r.amount>0)&&(metric==='roi'?r.settled:financial?(metric==='count'?r.count:r.settled):metric==='best'?r.main:metric==='rate'||metric==='top3rate'?r.finished:r.count)>=minimum).sort((a,b)=>value(b)-value(a)||(financial?b.settled-a.settled:b.top3-a.top3||b.wins-a.wins)||b.count-a.count||a.name.localeCompare(b.name,'ja')||String(a.key).localeCompare(String(b.key)));
}
export function rankingOverview(m,period='',minimum=1,personMetric='count'){
  return Object.fromEntries(['horse','jockey','month','venue'].map(kind=>[kind,recordRankings(m,kind,period,minimum,kind==='month'||kind==='venue'?'net':personMetric).slice(0,3)]));
}

export function jockeyProfile(m,name,period=''){
  const key=jockeyKey(name);if(!key)return null;
  const all=m.entries.filter(e=>jockeyKey(e.jockey)===key&&m.raceBy.get(e.race_id).race_date.startsWith(period));
  if(!m.entries.some(e=>jockeyKey(e.jockey)===key))return null;
  const stats=recordRankings(m,'jockey',period,1,'count').find(r=>r.key===key)||personRanking('jockey',key,key);
  return {...stats,all,entries:all.filter(e=>m.selected.has(e.id))};
}
