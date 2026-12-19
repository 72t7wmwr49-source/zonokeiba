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
