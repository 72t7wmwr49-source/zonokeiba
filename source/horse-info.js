export function normalizeSex(value){const s=String(value??'').normalize('NFKC').trim();if(['牡','牡馬'].includes(s))return '牡';if(['牝','牝馬'].includes(s))return '牝';if(['セ','セン','せん','騙','騸','せん馬'].includes(s))return 'セ';return '';}
export function parseSexAge(value){const text=String(value??'').normalize('NFKC').trim(),m=text.match(/^(牡|牝|セ|セン|せん|騙|騸)\s*(\d{1,2})?(?:歳)?$/);return m?{sex:normalizeSex(m[1]),age:m[2]===undefined?null:Number(m[2])}:{sex:'',age:null};}
export function japanYear(date=new Date()){return Number(new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Tokyo',year:'numeric'}).format(date));}
const yearOf=value=>/^\d{4}-\d{2}-\d{2}/.test(String(value??''))?Number(String(value).slice(0,4)):null;
const ageNumber=n=>n!==null&&n!==undefined&&n!==''&&Number.isInteger(Number(n))&&Number(n)>=0&&Number(n)<=40?Number(n):null;
export function horseBirthYear(h,entries=[],raceBy=new Map()){
  const birth=yearOf(h?.birth_date);if(birth)return {year:birth,source:'birth_date'};
  if(Number.isInteger(h?.birth_year))return {year:h.birth_year,source:'birth_year'};
  const years=[...new Set(entries.filter(e=>e.horse_id===h?.id).map(e=>{const y=yearOf(raceBy.get(e.race_id)?.race_date),age=ageNumber(e.age_at_race);return y&&y>=2001&&age!==null?y-age:null;}).filter(y=>y!==null))];
  return {year:years.length===1?years[0]:null,source:years.length===1?'race':null,conflict:years.length>1};
}
export function horseDemographics(h,entries=[],raceBy=new Map(),year=japanYear()){
  const info=horseBirthYear(h,entries,raceBy),age=info.year===null?null:ageNumber(year-info.year);
  const last=entries.filter(e=>e.horse_id===h?.id&&normalizeSex(e.sex_at_race)).sort((a,b)=>String(raceBy.get(b.race_id)?.race_date||'').localeCompare(String(raceBy.get(a.race_id)?.race_date||'')))[0];
  return {...info,age,sex:normalizeSex(h?.sex)||normalizeSex(last?.sex_at_race)};
}
export function entryDemographics(e,h,r,entries=[],raceBy=new Map()){
  const info=horseBirthYear(h,entries,raceBy),year=yearOf(r?.race_date),recorded=ageNumber(e?.age_at_race);
  const profileSex=normalizeSex(h?.sex);
  return {sex:normalizeSex(e?.sex_at_race)||(profileSex==='セ'?'':profileSex),age:recorded!==null?recorded:info.year!==null&&year>=2001?ageNumber(year-info.year):null};
}
export function sexAgeLabel(info){return `${info.sex||'性別未登録'} / ${info.age===null?'年齢未登録':info.age+'歳'}`;}
