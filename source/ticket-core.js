import {TYPES,integer} from './core.js';
export function betCount(type){return ['単勝','複勝'].includes(type)?1:type.startsWith('3')?3:2;}
const ordered=type=>['馬単','3連単'].includes(type);
export function expandBets(type,format,groups,amount){
  if(!TYPES.includes(type))throw Error('対応する券種を選んでください');
  amount=integer(amount,100);if(amount%100)throw Error('1点あたりの金額は100円単位です');
  const count=betCount(type),gs=groups.map(g=>String(g).normalize('NFKC').split(/[,、\s-]+/).filter(Boolean).map(n=>integer(n,1,18)));
  if(gs.some(g=>!g.length||new Set(g).size!==g.length))throw Error('馬番の空欄・重複を確認してください');
  let combos=[];
  function product(sets,prefix=[]){if(prefix.length===sets.length){if(new Set(prefix).size===count)combos.push(prefix);return;}for(const n of sets[prefix.length])product(sets,[...prefix,n]);}
  if(format==='normal') {if(gs.length!==1||gs[0].length!==count||new Set(gs[0]).size!==count)throw Error('券種に合う馬番を入力してください');combos=[gs[0]];}
  else if(format==='box'){if(gs.length!==1||gs[0].length<count)throw Error('ボックスの頭数を確認してください');product(Array.from({length:count},()=>gs[0]));}
  else if(format==='formation'){if(gs.length!==count)throw Error('各列の馬番を入力してください');product(gs);}
  else if(format==='axis1'&&!ordered(type)&&count>=2){if(gs.length!==2||gs[0].length!==1)throw Error('軸1頭と相手の馬番を入力してください');product([gs[0],...Array.from({length:count-1},()=>gs[1])]);}
  else if(format==='axis2'&&type==='3連複'){if(gs.length!==2||gs[0].length!==2)throw Error('軸2頭と相手の馬番を入力してください');product([[gs[0][0]],[gs[0][1]],gs[1]]);}
  else throw Error('この流しはフォーメーションで各着順の馬番を指定してください');
  const seen=new Set(),result=[];
  for(let ns of combos){if(!ordered(type))ns=[...ns].sort((a,b)=>a-b);const key=ns.join('-');if(!seen.has(key)){seen.add(key);result.push({type,numbers:ns.join('-'),amount});}}
  if(!result.length||result.length>300)throw Error('買い目は1〜300点で指定してください');
  return result;
}

const purchaseLabels={normal:'',box:'ボックス',formation:'フォーメーション',axis1:'ながし',axis2:'ながし'};
const numberKey=(type,ns)=>(ordered(type)?ns:[...ns].sort((a,b)=>a-b)).join('-');
function purchaseSelection(type,format,rows){
  const all=[...new Set(rows.flatMap(r=>r.numbers))].sort((a,b)=>a-b),keys=rows.map(r=>numberKey(type,r.numbers));
  const matches=groups=>{
    try{const expected=expandBets(type,format,groups,100).map(c=>c.numbers);return new Set(keys).size===keys.length&&expected.length===keys.length&&expected.every(key=>keys.includes(key));}catch{return false;}
  };
  if((format==='axis1'||format==='axis2')&&rows.length>1){
    const axis=all.filter(n=>rows.every(r=>r.numbers.includes(n))),others=all.filter(n=>!axis.includes(n)),count=format==='axis2'?2:1;
    if(axis.length===count&&matches([axis.join(','),others.join(',')]))return {kind:'axis',lines:[{label:'軸',numbers:axis},{label:'相手',numbers:others}]};
  }
  if(format==='box'&&matches([all.join(',')]))return {kind:'box',lines:[{label:'ボックス',numbers:all}]};
  if(format==='formation'&&type==='ワイド'){
    // A two-column unordered formation is a complete graph except for
    // pairs wholly within one exclusive column. Recover only exact matches.
    const edge=new Set(keys),universal=all.filter(n=>all.every(k=>k===n||edge.has(numberKey(type,[n,k])))),rest=all.filter(n=>!universal.includes(n)),components=[];
    while(rest.length){const component=[rest.shift()];for(let i=0;i<component.length;i++)for(let j=rest.length-1;j>=0;j--)if(!edge.has(numberKey(type,[component[i],rest[j]])))component.push(...rest.splice(j,1));components.push(component);}
    if(components.length<=2){let columns=[...(components[0]||[]),...universal],second=[...(components[1]||[]),...universal];if(columns.length>second.length)[columns,second]=[second,columns];columns.sort((a,b)=>a-b);second.sort((a,b)=>a-b);if(matches([columns.join(','),second.join(',')]))return {kind:'formation',lines:[{label:'1列目',numbers:columns},{label:'2列目',numbers:second}]};}
  }
  if(format==='formation'&&ordered(type)){
    const columns=Array.from({length:betCount(type)},(_,i)=>[...new Set(rows.map(r=>r.numbers[i]))].sort((a,b)=>a-b));
    if(matches(columns.map(ns=>ns.join(','))))return {kind:'formation',lines:columns.map((numbers,i)=>({label:(i+1)+'着',numbers}))};
  }
  return {kind:'combinations',lines:rows.map(r=>({numbers:r.numbers}))};
}

export function groupPurchasedTickets(m,combinations){
  const groups=new Map();
  for(const combination of combinations){
    const ticket=m.tickets.get(combination.ticket_id);if(!ticket)continue;
    const format=ticket.purchase_format||'normal',batch=['box','formation','axis1','axis2'].includes(format)&&ticket.purchased_at;
    // The existing batch RPC uses one transaction timestamp for every expanded ticket.
    // Keep purchases with missing timestamps or normal single bets separate.
    const key=JSON.stringify(batch?['batch',ticket.race_id,ticket.ticket_type,format,ticket.purchased_at]:['ticket',ticket.id]);
    if(!groups.has(key))groups.set(key,{key,raceId:ticket.race_id,type:ticket.ticket_type,format,formatLabel:purchaseLabels[format]||'',purchasedAt:ticket.purchased_at||'',combinations:[]});
    groups.get(key).combinations.push({...combination,numbers:m.comboHorses(combination.id).map(e=>e.horse_number)});
  }
  const summarize=group=>{
    group.combinations.sort((a,b)=>{for(let i=0;i<Math.max(a.numbers.length,b.numbers.length);i++){const difference=(a.numbers[i]||0)-(b.numbers[i]||0);if(difference)return difference;}return String(a.id).localeCompare(String(b.id));});
    const sum=key=>group.combinations.reduce((total,c)=>total+Number(c[key]||0),0),confirmed=group.combinations.filter(c=>c.finalized),amounts=new Set(group.combinations.map(c=>Number(c.amount))),sumConfirmed=key=>confirmed.reduce((total,c)=>total+Number(c[key]||0),0);
    const amount=sum('amount'),payout=sumConfirmed('payout'),refund=sumConfirmed('refund'),settled=confirmed.length===group.combinations.length;
    const wins=confirmed.filter(c=>c.payout>0).map(c=>{const unit=Number(c.payout)*100/Number(c.amount);return {numbers:c.numbers,payout:Number(c.payout),unit:Number.isSafeInteger(unit)&&c.amount>0?unit:null};});
    return {...group,amount,payout,refund,settled,uniformAmount:amounts.size===1?[...amounts][0]:null,wins,selection:purchaseSelection(group.type,group.format,group.combinations),outcome:settled?(refund===amount?'全額返還':payout>0?'的中':'不的中'):'未確定'};
  };
  const receipts=[];
  for(const group of [...groups.values()].sort((a,b)=>a.purchasedAt.localeCompare(b.purchasedAt)||a.key.localeCompare(b.key))){
    const receipt=summarize(group);let merged=false;
    if(receipt.selection.kind==='axis'&&receipt.uniformAmount!==null){
      for(let i=0;i<receipts.length;i++){
        const target=receipts[i];
        if(target.selection.kind!=='axis'||target.raceId!==receipt.raceId||target.type!==receipt.type||target.format!==receipt.format||target.uniformAmount!==receipt.uniformAmount||target.selection.lines[0].numbers.join(',')!==receipt.selection.lines[0].numbers.join(','))continue;
        const keys=new Set(target.combinations.map(c=>numberKey(target.type,c.numbers)));
        if(receipt.combinations.some(c=>keys.has(numberKey(receipt.type,c.numbers))))continue;
        const combined=summarize({...target,key:target.key+'|'+receipt.key,combinations:[...target.combinations,...receipt.combinations]});
        if(combined.selection.kind!=='axis')continue;
        receipts[i]=combined;merged=true;break;
      }
    }
    if(!merged)receipts.push(receipt);
  }
  return receipts;
}
