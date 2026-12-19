import assert from 'node:assert/strict';
import {model} from '../core.js';
import {expandBets,groupPurchasedTickets} from '../ticket-core.js';

export function receiptFixture(){
  const data={races:[{id:'receipt-race',race_date:'2026-12-13',venue:'阪神',race_number:11,name:'表示確認',finalized:true}],horses:[],race_entries:[],predictions:[],tickets:[],ticket_combinations:[],ticket_horses:[]};
  for(let n=1;n<=18;n++){data.horses.push({id:'h'+n,name:'馬'+n});data.race_entries.push({id:'e'+n,race_id:'receipt-race',horse_id:'h'+n,horse_number:n,status:'pending'});}
  function add(type,format,groups,date,prefix){
    for(const [i,bet] of expandBets(type,format,groups,200).entries()){
      const ns=bet.numbers.split('-').map(Number),ticket=prefix+'t'+i,id=prefix+'c'+i;
      data.tickets.push({id:ticket,race_id:'receipt-race',ticket_type:type,purchase_format:format,purchased_at:date});
      data.ticket_combinations.push({id,ticket_id:ticket,race_id:'receipt-race',amount:200,payout:type==='ワイド'&&ns.includes(5)?1800:0,refund:0,finalized:true});
      ns.forEach((n,j)=>data.ticket_horses.push({combination_id:id,entry_id:'e'+n,position:j+1}));
    }
  }
  add('ワイド','axis1',['9','4,5,8,12,13,15,18'],'2026-12-13T00:01:00.123456+00:00','wide');
  add('馬連','axis1',['9','3,17'],'2026-12-13T00:02:00.123456+00:00','pair');
  return data;
}

export async function ticketDisplayTests(){
  let checks=0;const ok=(name,fn)=>{fn();checks++;console.log('PASS',name);};
  const groups=data=>{const m=model(data);return groupPurchasedTickets(m,m.combos);};
  function example(type,format,numbers){const data=receiptFixture();data.tickets=[];data.ticket_combinations=[];data.ticket_horses=[];numbers.forEach((ns,i)=>{data.tickets.push({id:'t'+i,race_id:'receipt-race',ticket_type:type,purchase_format:format,purchased_at:'2026-12-13T00:03:00+00:00'});data.ticket_combinations.push({id:'c'+i,ticket_id:'t'+i,race_id:'receipt-race',amount:100,payout:0,refund:0,finalized:false});ns.forEach((n,j)=>data.ticket_horses.push({combination_id:'c'+i,entry_id:'e'+n,position:j+1}));});return data;}
  ok('参考画像の9点を購入単位の2枚にまとめる',()=>{const result=groups(receiptFixture());assert.equal(result.length,2);assert.equal(result[0].type+result[0].formatLabel,'ワイドながし');assert.equal(result[0].amount,1400);assert.equal(result[0].payout,1800);assert.equal(result[0].outcome,'的中');assert.equal(result[0].uniformAmount,200);assert.equal(result[1].amount,400);assert.equal(result[1].payout,0);assert.equal(result[1].outcome,'不的中');});
  ok('軸09と相手7頭・単価900円と総額1800円を区別',()=>{const group=groups(receiptFixture())[0];assert.equal(group.selection.kind,'axis');assert.deepEqual(group.selection.lines[0].numbers,[9]);assert.deepEqual(group.selection.lines[1].numbers,[4,5,8,12,13,15,18]);assert.deepEqual(group.wins[0],{numbers:[5,9],payout:1800,unit:900});});
  ok('購入日時の異なる追加購入を混ぜない',()=>{const data=receiptFixture();data.tickets[0].purchased_at='2026-12-13T00:01:00.123457+00:00';assert.equal(groups(data).length,3);});
  ok('5点と2点に分けた同じ軸の流しを7点として表示',()=>{const data=receiptFixture();data.tickets.filter(t=>t.ticket_type==='ワイド').slice(5).forEach(t=>t.purchased_at='2026-12-13T00:03:00.123456+00:00');const receipts=groups(data);assert.equal(receipts.length,2);assert.equal(receipts[0].amount,1400);assert.equal(receipts[0].combinations.length,7);assert.deepEqual(receipts[0].selection.lines[1].numbers,[4,5,8,12,13,15,18]);});
  ok('同じ買い目の追加購入は別の記録として表示',()=>{const data=receiptFixture(),copy=structuredClone(data);for(const t of copy.tickets){t.id='extra-'+t.id;t.purchased_at='2026-12-13T00:05:00.123456+00:00';}for(const c of copy.ticket_combinations){c.id='extra-'+c.id;c.ticket_id='extra-'+c.ticket_id;}for(const h of copy.ticket_horses)h.combination_id='extra-'+h.combination_id;data.tickets.push(...copy.tickets);data.ticket_combinations.push(...copy.ticket_combinations);data.ticket_horses.push(...copy.ticket_horses);const receipts=groups(data);assert.equal(receipts.length,4);assert.equal(receipts.reduce((sum,r)=>sum+r.amount,0),3600);});
  ok('日時のない過去データや通常馬券を推測で結合しない',()=>{for(const kind of ['no-date','normal']){const data=receiptFixture();data.tickets.forEach(t=>{if(kind==='no-date')delete t.purchased_at;else t.purchase_format='normal';});assert.equal(groups(data).length,9);}});
  ok('同じ購入日時でも券種やレースの異なる記録を分ける',()=>{const data=receiptFixture();data.tickets.forEach(t=>t.purchased_at=data.tickets[0].purchased_at);assert.equal(groups(data).length,2);});
  ok('一部未確定の払戻を0円確定や的中として表示しない',()=>{const data=receiptFixture(),winner=data.ticket_combinations.find(c=>c.payout>0);winner.finalized=false;const group=groups(data)[0];assert.equal(group.settled,false);assert.equal(group.payout,0);assert.equal(group.outcome,'未確定');assert.equal(group.wins.length,0);});
  ok('点ごとの金額の違い・計算できない払戻単価を正確に扱う',()=>{const data=receiptFixture(),winner=data.ticket_combinations.find(c=>c.payout>0);winner.amount=300;winner.payout=100;const group=groups(data)[0];assert.equal(group.uniformAmount,null);assert.equal(group.amount,1500);assert.equal(group.wins[0].unit,null);assert.equal(group.wins[0].payout,100);});
  ok('全額返還は的中と区別し返還金を合計',()=>{const data=receiptFixture();data.ticket_combinations.forEach(c=>{c.payout=0;c.refund=c.amount;});const group=groups(data)[0];assert.equal(group.outcome,'全額返還');assert.equal(group.refund,1400);assert.equal(group.payout,0);});
  ok('軸が特定できない1点は組番をそのまま表示',()=>{const data=receiptFixture();data.ticket_combinations=data.ticket_combinations.slice(0,1);assert.equal(groups(data)[0].selection.kind,'combinations');});
  ok('不完全なボックスを完全なボックスとして表示しない',()=>{const data=receiptFixture();data.tickets.forEach(t=>{t.ticket_type='馬連';t.purchase_format='box';});assert.equal(groups(data)[0].selection.kind,'combinations');});
  ok('順序付きの買い目を並べ替えない・元データを変更しない',()=>{const data=example('馬単','normal',[[9,4]]),before=JSON.stringify(data),group=groups(data)[0];assert.deepEqual(group.combinations[0].numbers,[9,4]);assert.equal(JSON.stringify(data),before);});
  ok('3連複の軸1頭・軸2頭を区別して表示',()=>{assert.deepEqual(groups(example('3連複','axis1',[[1,2,3],[1,2,4],[1,3,4]]))[0].selection.lines.map(line=>line.numbers),[[1],[2,3,4]]);assert.deepEqual(groups(example('3連複','axis2',[[1,2,3],[1,2,5]]))[0].selection.lines.map(line=>line.numbers),[[1,2],[3,5]]);});
  ok('完全なボックスと順序付きフォーメーションを圧縮表示',()=>{const box=groups(example('馬連','box',[[1,2],[1,3],[2,3]]))[0];assert.equal(box.selection.kind,'box');assert.deepEqual(box.selection.lines[0].numbers,[1,2,3]);const formation=groups(example('馬単','formation',[[2,1],[2,3],[4,1],[4,3]]))[0];assert.equal(formation.selection.kind,'formation');assert.deepEqual(formation.selection.lines.map(line=>line.numbers),[[2,4],[1,3]]);});
  ok('ワイド12点を同じ買い目の1列目・2列目で表示',()=>{const bets=expandBets('ワイド','formation',['4,12,15','4,5,11,12,13,15'],100),g=groups(example('ワイド','formation',bets.map(b=>b.numbers.split('-').map(Number))))[0];assert.equal(g.selection.kind,'formation');assert.deepEqual(g.selection.lines.map(l=>l.label),['1列目','2列目']);assert.deepEqual(g.selection.lines.map(l=>l.numbers),[[4,12,15],[4,5,11,12,13,15]]);assert.equal(g.combinations.length,12);});
  ok('ワイドの重複・列の重なりを含む225通りで買い目と金額を保持',()=>{for(let a=1;a<16;a++)for(let b=1;b<16;b++){const ns=mask=>[1,2,3,4].filter((_,i)=>mask&(1<<i));let bets;try{bets=expandBets('ワイド','formation',[ns(a).join(','),ns(b).join(',')],100);}catch{continue;}const g=groups(example('ワイド','formation',bets.map(b=>b.numbers.split('-').map(Number))))[0];assert.equal(g.selection.kind,'formation');assert.deepEqual(expandBets('ワイド','formation',g.selection.lines.map(l=>l.numbers.join(',')),100).map(b=>b.numbers).sort(),bets.map(b=>b.numbers).sort());assert.equal(g.amount,bets.length*100);}});
  ok('二列で表せない途中取消後の買い目を勝手に補わない',()=>{const g=groups(example('ワイド','formation',[[1,2],[2,3],[3,4],[4,5],[1,5]]))[0];assert.equal(g.selection.kind,'combinations');assert.equal(g.combinations.length,5);});
  console.log('TICKET DISPLAY:',checks,'checks passed');return checks;
}
if(process.argv[1]?.replaceAll('\\','/').endsWith('/tests/ticket-display.mjs'))await ticketDisplayTests();
