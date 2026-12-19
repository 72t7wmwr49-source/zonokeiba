import {integer} from './core.js';
export function parseTopNumbers(value){const text=String(value??'').normalize('NFKC').trim();if(!text)return [];const ns=text.split(/[,、\s]+/).filter(Boolean).map(x=>integer(x,1,18));if(new Set(ns).size!==ns.length)throw Error('同じ着順の馬番が重複しています');return ns;}
export function validatePartialResults(top,selected,entries,finalize){
  const byNumber=new Map(entries.map(e=>[e.horse_number,e])),ranks=new Map();let seen=0;
  const normalized=[1,2,3].map(position=>({position,numbers:parseTopNumbers(top[position]??'')}));
  for(const t of normalized){if(finalize&&t.numbers.length&&t.position!==seen+1)throw Error('1〜3着の順番を確認してください。同着の次の順位は飛ばしてください');for(const n of t.numbers){if(!byNumber.has(n))throw Error(`${n}番が出走馬に登録されていません`);if(ranks.has(n))throw Error(`${n}番が複数の着順に入っています`);ranks.set(n,t.position);}seen+=t.numbers.length;}
  if(finalize&&seen<3)throw Error('1〜3着の馬番を入力してください。同着はカンマ区切りで入力できます');
  const entryBy=new Map(entries.map(e=>[e.id,e]));
  const result=selected.map(s=>{const entry=entryBy.get(s.id);if(!entry)throw Error('購入馬の出走情報が見つかりません');let status=s.status,finish=s.finish_position;
    if(ranks.has(entry.horse_number)){
      const rank=ranks.get(entry.horse_number);if((finish!==null&&finish!==''&&Number(finish)!==rank)||!['pending','finished'].includes(status))throw Error(`${entry.horse_number}番の着順と1〜3着の入力が一致しません`);status='finished';finish=rank;
    }else if(status==='finished'){
      finish=integer(finish,1,18);if(finish<=3)throw Error(`${entry.horse_number}番の1〜3着の馬番も入力してください`);
    }else{
      if(!['pending','scratched','excluded','dnf','disqualified'].includes(status))throw Error('出走状態を確認してください');if(finish!==null&&finish!=='')throw Error('完走以外の馬の着順は空欄にしてください');finish=null;
    }
    if(finalize&&status==='pending')throw Error(`${entry.horse_number}番の着順または取消・中止等を入力してください`);
    return {id:s.id,status,finish_position:finish};
  });
  return {top:normalized,selected:result};
}
