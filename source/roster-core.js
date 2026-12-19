import {parseSexAge,normalizeSex} from './horse-info.js';
import {integer,normalize} from './core.js';

export function cleanRosterText(value){return String(value??'').normalize('NFKC').replace(/\u3000/g,' ').replace(/[‐‑‒–—―−]/g,'-').replace(/騎\s*手/g,'騎手').replace(/馬\s*番/g,'馬番');}
const key=s=>normalize(s).replace(/[\s.．・]/g,'');
const badName=/^(?:馬名|騎手|ジョッキー|枠|枠番|馬番|取消|除外|未定|未読|人気|オッズ|調教師|斤量|性齢)$/;
export function cleanHorseName(value){const s=cleanRosterText(value).trim().replace(/\s+B$/,'').replace(/\s/g,'');return s.length>=2&&s.length<=40&&/\p{L}/u.test(s)&&!badName.test(s)&&!/^(?:(?:牡|牝|セ|騙|せん)\d+|[0-9.\-]+)$/.test(s)?s:'';}
export function cleanJockey(value){const s=cleanRosterText(value).trim().replace(/^[▲△☆◇★]+\s*/,'').replace(/\s/g,'');return s.length<=40&&/\p{L}/u.test(s)&&!badName.test(s)&&!/(?:牡|牝|セ|騙|せん)\d|\d(?:kg|キロ)|美浦|栗東/.test(s)&&!/^\d/.test(s)?s:'';}
export function gateForNumber(number,total){
  if(!Number.isInteger(total)||total<1||total>18||number<1||number>total)return null;
  if(total<=8)return number;
  const base=Math.floor(total/8),extra=total%8;let limit=0;
  for(let gate=1;gate<=8;gate++){limit+=base+(gate>8-extra?1:0);if(number<=limit)return gate;}
  return null;
}
function finish(rows,text,warnings=[]){
  const byNumber=new Map(),hasValue=value=>value!==null&&value!==undefined&&value!=='';
  for(const r of rows){r.horse_number=Number(r.horse_number);if(!r.name||!Number.isInteger(r.horse_number)||r.horse_number<1||r.horse_number>18)continue;
    const gate=Number(r.gate_number);r.gate_number=Number.isInteger(gate)&&gate>=1&&gate<=8?gate:null;r.jockey=cleanJockey(r.jockey);r.conflicts=r.conflicts||[];
    const previous=byNumber.get(r.horse_number);if(previous){for(const field of ['name','gate_number','jockey','sex','age']){if(hasValue(previous[field])&&hasValue(r[field])&&key(previous[field])!==key(r[field])){previous.conflicts.push(`${field==='name'?'馬名':field==='gate_number'?'枠番':field==='jockey'?'騎手':field==='sex'?'性別':'年齢'}：${previous[field]} / ${r[field]}`);previous.resolved=false;}else if(!hasValue(previous[field]))previous[field]=r[field];}}
    else byNumber.set(r.horse_number,r);
    if(previous)for(const field of ['odds','popularity'])if(hasValue(r[field]))previous[field]=r[field];
  }
  const result=[...byNumber.values()].sort((a,b)=>a.horse_number-b.horse_number);
  const firstRow=cleanRosterText(text).split(/\r?\n/).findIndex(line=>/^\s*\d{1,2}\s+\d{1,2}\s+\S/.test(line));
  const prefix=cleanRosterText(text).split(/\r?\n/).slice(0,firstRow<0?8:firstRow).join('\n');
  const counts=[...new Set([...prefix.matchAll(/(?:出走|全)?\s*(\d{1,2})\s*頭/g)].map(m=>Number(m[1])).filter(n=>n>=1&&n<=18))];
  const total=counts.length===1?counts[0]:null;
  if(total&&result.length===total&&result.every((r,i)=>r.horse_number===i+1)&&result.some(r=>r.gate_number)&&result.every(r=>!r.gate_number||r.gate_number===gateForNumber(r.horse_number,total))){
    for(const r of result)if(!r.gate_number){r.gate_number=gateForNumber(r.horse_number,total);r.gate_derived=true;}
    if(result.some(r=>r.gate_derived))warnings.push('全頭の馬番・出走頭数と読めた枠番が一致したため、空欄の枠番を枠順の規則で補完しました。画像と確認してください。');
  }
  if(total&&result.length!==total)warnings.push(`画面に${total}頭とありますが、読めた出走馬は${result.length}頭です。続きの画像を追加するか内容を確認してください。`);
  if(!result.length)warnings.push('出走馬の行を読み取れませんでした。馬番・馬名・騎手が見える画像、または読み取り文字を確認してください。');
  if(result.some(r=>!r.gate_number||!r.jockey))warnings.push('枠番または騎手が読めない行は空欄にしています。必要に応じて修正できます。');
  return {rows:result,total,warnings:[...new Set(warnings)],text};
}
export function parseRosterText(text){
  const cleaned=cleanRosterText(text),lines=cleaned.split(/\r?\n/),rows=[];let horseFirst=false;
  for(const line of lines){
    if(line.includes('馬名')&&line.includes('馬番')){horseFirst=line.includes('枠')&&line.indexOf('馬番')<line.indexOf('枠');continue;}
    const prefix=line.match(/^\s*(\d{1,2})\s+(\d{1,2})\s+(.+)$/);if(!prefix)continue;
    const first=Number(prefix[1]),second=Number(prefix[2]),horse_number=horseFirst?first:second,gate_number=horseFirst?second:first;
    if(horse_number<1||horse_number>18||gate_number<1||gate_number>8)continue;
    const rest=prefix[3].trim(),age=rest.match(/\s+(?:牡|牝|セ|セン|騙|せん)\s*\d{1,2}(?:歳)?(?=\s|$)/);
    let name='',jockey='';
    if(age){name=cleanHorseName(rest.slice(0,age.index));const after=rest.slice(age.index+age[0].length).trim();const weight=after.match(/^\d{2}(?:\.\d)?\s+(.+)$/);if(weight){const value=weight[1].split(/\s+(?:\d|美浦|栗東|人気|[()])/)[0];jockey=cleanJockey(value);}}
    else{
      let columns=rest.split(/\t+| {2,}/).map(s=>s.trim()).filter(Boolean);
      if(columns.length>=2){name=cleanHorseName(columns[0]);jockey=cleanJockey(columns[1]);}
      else{const pieces=rest.split(/\s+/);if(pieces.length===2){name=cleanHorseName(pieces[0]);jockey=cleanJockey(pieces[1]);}}
    }
    if(name)rows.push({horse_number,gate_number,name,jockey,...parseSexAge(age?.[0]?.trim()),confidence:null,conflicts:[]});
  }
  return finish(rows,cleaned);
}
function splitRosterLine(line,delimiter){
  const values=[];let value='',quoted=false;
  for(let i=0;i<line.length;i++){const ch=line[i];if(ch==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(ch===delimiter&&!quoted){values.push(value.trim());value='';}else value+=ch;}
  if(quoted)throw Error('引用符が閉じていない行があります。1頭を1行にしてください');values.push(value.trim());return values;
}
export function parsePastedRoster(text){
  const cleaned=cleanRosterText(text).replace(/^\uFEFF/,''),lines=cleaned.split(/\r?\n/).filter(line=>line.trim());
  const delimiter=lines.some(l=>l.includes('\t'))?'\t':lines.some(l=>l.includes(','))?',':null;
  if(!delimiter)return parseRosterText(cleaned);
  const aliases={馬番:'horse_number',枠:'gate_number',枠番:'gate_number',馬名:'name',性齢:'sex_age',性別:'sex',性:'sex',年齢:'age',馬齢:'age',騎手:'jockey',騎手名:'jockey',ジョッキー:'jockey',人気:'popularity',単勝人気:'popularity',オッズ:'odds',単勝オッズ:'odds'};
  let columns=null,rows=[],warnings=[];
  for(const [i,line]of lines.entries()){
    const cells=splitRosterLine(line,delimiter),labels=cells.map(c=>aliases[c.replace(/\s/g,'')]);
    if(labels.includes('horse_number')&&labels.includes('name')){columns=labels;continue;}
    if(cells.length<3||!/^\d{1,2}$/.test(cells[columns?columns.indexOf('horse_number'):0]||'')){warnings.push(`${i+1}行目は出走馬の行として取り込めませんでした。必要な行が抜けていないか確認してください。`);continue;}
    const keys=columns||(cells.length>=6?['horse_number','gate_number','name','sex','age','jockey']:['horse_number','gate_number','name','sex_age','jockey']),r={};keys.forEach((k,n)=>{if(k)r[k]=cells[n]??'';});
    if(!cleanHorseName(r.name)||Number(r.horse_number)<1||Number(r.horse_number)>18){warnings.push(`${i+1}行目は馬番・馬名を確認できず取り込んでいません。確認画面で追加してください。`);continue;}
    const mixed=parseSexAge(r.sex_age||r.sex);const sex=normalizeSex(r.sex)||mixed.sex,ageText=String(r.age??'').replace(/歳$/,'');
    if((r.sex||r.sex_age)&&!sex)warnings.push(`${i+1}行目の性別は取り込めず空欄です。確認してください。`);
    rows.push({horse_number:Number(r.horse_number),gate_number:r.gate_number?Number(r.gate_number):null,name:cleanHorseName(r.name),jockey:cleanJockey(r.jockey),sex,age:ageText===''?mixed.age:Number(ageText),odds:r.odds??null,popularity:r.popularity??null,confidence:null,conflicts:[]});
  }
  return finish(rows,cleaned,warnings);
}
export function extractRosterWords(data){
  if(Array.isArray(data.words))return data.words;
  const words=[];function walk(node){if(!node||typeof node!=='object')return;if(Array.isArray(node.words)){words.push(...node.words);return;}for(const name of ['blocks','paragraphs','lines'])if(Array.isArray(node[name]))for(const child of node[name])walk(child);}
  walk(data);return words;
}
function wordBox(word){const b=word.bbox||{};return {text:cleanRosterText(word.text).trim(),x0:Number(b.x0),x1:Number(b.x1),y0:Number(b.y0),y1:Number(b.y1),confidence:Number(word.confidence??100)};}
const cx=w=>(w.x0+w.x1)/2,cy=w=>(w.y0+w.y1)/2;
function textLines(words){const lines=[];for(const w of [...words].sort((a,b)=>cy(a)-cy(b)||a.x0-b.x0)){let line=lines.find(l=>Math.abs(l.y-cy(w))<=Math.max(6,Math.min(16,(w.y1-w.y0)*.45)));if(!line){line={y:cy(w),words:[]};lines.push(line);}line.words.push(w);}for(const l of lines)l.words.sort((a,b)=>a.x0-b.x0);return lines;}
function headers(words){
  const labels=['枠番','枠','馬番','馬名','騎手','ジョッキー','性齢','斤量','負担重量','人気','オッズ','馬体重','調教師','厩舎'];const found=[];
  for(const line of textLines(words)){for(let i=0;i<line.words.length;i++){let value='';for(let j=i;j<Math.min(i+5,line.words.length);j++){if(j>i&&line.words[j].x0-line.words[j-1].x1>40)break;value+=line.words[j].text.replace(/\s/g,'');const label=labels.find(l=>value===l);if(label){const a=line.words[i],b=line.words[j];found.push({label,x0:a.x0,x1:b.x1,y0:Math.min(a.y0,b.y0),y1:Math.max(a.y1,b.y1)});}}}}
  return found;
}
export function parseRosterWords(words,text=''){
  const ws=words.map(wordBox).filter(w=>w.text&&[w.x0,w.x1,w.y0,w.y1].every(Number.isFinite)),hs=headers(ws);
  const number=hs.find(h=>h.label==='馬番'&&hs.some(n=>n.label==='馬名'&&Math.abs(cy(n)-cy(h))<60&&cx(n)>cx(h)));
  const name=number&&hs.find(h=>h.label==='馬名'&&Math.abs(cy(h)-cy(number))<60&&cx(h)>cx(number));
  const jockey=name&&hs.find(h=>['騎手','ジョッキー'].includes(h.label)&&Math.abs(cy(h)-cy(name))<60&&cx(h)>cx(name));
  const gate=number&&hs.find(h=>['枠','枠番'].includes(h.label)&&Math.abs(cy(h)-cy(number))<60&&cx(h)<cx(number));
  if(!number||!name||!jockey)return finish([],text,['列見出しの位置が確実に読めないため、文字の行から解析しています。']);
  const yStart=Math.max(number.y1,name.y1,jockey.y1),tol=Math.max(9,Math.min(28,gate?(cx(number)-cx(gate))*.4:24));
  const anchors=textLines(ws.filter(w=>w.y0>yStart&&Math.abs(cx(w)-cx(number))<=tol&&/^\d{1,2}$/.test(w.text))).map(l=>({text:l.words.map(w=>w.text).join(''),y:l.y})).filter(a=>Number(a.text)>=1&&Number(a.text)<=18);
  const relevantHeaders=hs.filter(h=>Math.abs(cy(h)-cy(name))<60),nextName=relevantHeaders.filter(h=>h.x0>name.x1).sort((a,b)=>a.x0-b.x0)[0];
  const beforeJockey=relevantHeaders.filter(h=>h.x1<jockey.x0&&h.label!=='馬名').sort((a,b)=>b.x1-a.x1)[0],afterJockey=relevantHeaders.filter(h=>h.x0>jockey.x1).sort((a,b)=>a.x0-b.x0)[0];
  const jockeyLeft=Math.max(jockey.x0-60,(beforeJockey?.x1??0)+3),jockeyRight=(afterJockey?.x0??Infinity)-3;
  const nameLeft=number.x1+4,nameRight=Math.min((nextName?.x0??jockey.x0)-4,jockeyLeft-3);
  const rows=[];
  for(let i=0;i<anchors.length;i++){
    const anchor=anchors[i],gap=i+1<anchors.length?anchors[i+1].y-anchor.y:i>0?anchor.y-anchors[i-1].y:80;
    const top=i? (anchor.y+anchors[i-1].y)/2:yStart+1,bottom=i+1<anchors.length?(anchor.y+anchors[i+1].y)/2:anchor.y+Math.max(25,gap*.55);
    const rowWords=ws.filter(w=>cy(w)>top&&cy(w)<bottom);
    function field(left,right,clean){const lines=textLines(rowWords.filter(w=>cx(w)>=left&&cx(w)<right));return lines.map(l=>({value:clean(l.words.map(w=>w.text).join(' ')),distance:Math.abs(l.y-anchor.y),confidence:l.words.reduce((s,w)=>s+w.confidence,0)/l.words.length})).filter(l=>l.value).sort((a,b)=>a.distance-b.distance)[0];}
    const horse=field(nameLeft,nameRight,cleanHorseName),rider=field(jockeyLeft,jockeyRight,value=>cleanJockey(value.replace(/^\d+(?:\.\d+)?\s*/,'')));
    const ageHeader=relevantHeaders.find(h=>h.label==='性齢');const ageCell=ageHeader?field(ageHeader.x0-10,(relevantHeaders.filter(h=>h.x0>ageHeader.x1).sort((a,b)=>a.x0-b.x0)[0]?.x0??jockeyLeft)-3,value=>parseSexAge(value).sex?value:''):null;
    const sexAge=parseSexAge(ageCell?.value);
    const gateWord=gate?rowWords.filter(w=>/^\d$/.test(w.text)&&Math.abs(cx(w)-cx(gate))<Math.max(10,tol)).sort((a,b)=>Math.abs(cy(a)-anchor.y)-Math.abs(cy(b)-anchor.y))[0]:null;
    if(horse)rows.push({horse_number:Number(anchor.text),gate_number:gateWord?Number(gateWord.text):null,name:horse.value,jockey:rider?.value||'',...sexAge,confidence:Math.min(horse.confidence,rider?.confidence??100),conflicts:[]});
  }
  return finish(rows,text);
}
export function parseRoster(text,words=[]){
  const coordinates=words.length?parseRosterWords(words,text):null;
  if(coordinates?.rows.length)return coordinates;
  return parseRosterText(text);
}
export function combineRosters(results){return finish(results.flatMap(r=>r.rows),results.map(r=>r.text).join('\n'),results.flatMap(r=>r.warnings));}
export function validateRoster(rows){
  if(!rows.length||rows.length>18)throw Error('出走馬を1〜18頭で確認してください');const numbers=new Set();
  return rows.map(r=>{const number=integer(r.horse_number,1,18);if(numbers.has(number))throw Error(`${number}番が重複しています`);numbers.add(number);if(r.sex&&!normalizeSex(r.sex))throw Error(`${number}番の性別を確認してください`);const name=cleanHorseName(r.name);if(!name)throw Error(`${number}番の馬名を確認してください`);if(r.conflicts?.length&&!r.resolved)throw Error(`${number}番の読み取り結果が画像間で異なります。確認してください`);return {horse_number:number,gate_number:r.gate_number===''||r.gate_number===null?null:integer(r.gate_number,1,8),name,jockey:cleanJockey(r.jockey)||null,horse_id:r.horse_id||null,sex:normalizeSex(r.sex)||null,age:r.age===null||r.age===undefined||r.age===''?null:integer(r.age,0,40),popularity:r.popularity===null||r.popularity===undefined||r.popularity===''?null:integer(r.popularity,1,18),odds:rosterOdds(r.odds)};});
}

function rosterOdds(value){if(value===null||value===undefined||value==='')return null;const n=Number(value);if(!Number.isFinite(n)||n<1||n>999999.9)throw Error('単勝オッズを1〜999999.9で確認してください');return n;}
