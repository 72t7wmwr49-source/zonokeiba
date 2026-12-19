import {VENUES,integer} from './core.js';
import {validateRoster} from './roster-core.js';

export function validateSourceCard(data,race,{createRace=false,results=false}={}){
  if(data?.version!==1||!data.source||!Array.isArray(data.rows))throw Error('取得結果の形式を確認できませんでした。更新ファイルを確認してください');
  const s=data.source;let url;try{url=new URL(s.url);}catch{throw Error('取得元のURLを確認できませんでした');}
  if(url.protocol!=='https:'||url.username||url.password||url.port||!['race.netkeiba.com','www.jra.go.jp','jra.go.jp','www.jra.jp','jra.jp'].includes(url.hostname))throw Error('取得元のURLを確認できませんでした');
  if(!['jra','netkeiba'].includes(s.provider)||!/^20\d{2}-\d{2}-\d{2}$/.test(s.race_date)||!VENUES.includes(s.venue))throw Error('取得元の日付・会場を確認できませんでした');
  const number=integer(s.race_number,1,12);
  const date=new Date(s.race_date+'T00:00:00Z');if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==s.race_date)throw Error('取得元の日付が不正です');
  if(!createRace&&(!race||race.race_date!==s.race_date||race.venue!==s.venue||Number(race.race_number)!==number))throw Error(`取得元は ${s.race_date} ${s.venue}${number}R です。登録先のレース情報と一致しません。レース情報かURLを確認してください`);
  const metadata={name:String(s.name||'').trim().slice(0,120)||null,surface:['芝','ダート','障害'].includes(s.surface)?s.surface:null,distance:s.distance===null||s.distance===undefined?null:integer(s.distance,100,10000),weather:String(s.weather||'').slice(0,30)||null,track_condition:['良','稍重','重','不良'].includes(s.track_condition)?s.track_condition:null,grade:String(s.grade||'').slice(0,30)||null};
  if(createRace&&(!metadata.name||!metadata.surface||metadata.distance===null))throw Error('レース名・芝／ダート・距離を取得できませんでした。ページの公開状態を確認してください。レースはまだ登録していません');
  const rows=validateRoster(data.rows.map(r=>({horse_number:r.horse_number,gate_number:r.gate_number??null,name:r.name,jockey:r.jockey??'',sex:r.sex??'',age:r.age??null,popularity:r.popularity??null,odds:r.odds??null,conflicts:[]})));
  if(rows.some((r,i)=>r.horse_number!==i+1))throw Error('全頭の馬番を確認できませんでした');
  const complete=results&&s.result_complete===true;
  if(complete)for(const row of data.rows){if(!['finished','scratched','excluded','dnf','disqualified'].includes(row.status)||row.status==='finished'&&(!Number.isInteger(row.finish_position)||row.finish_position<1||row.finish_position>18)||row.status!=='finished'&&row.finish_position!==null)throw Error('公式結果が不完全です。登録済みの結果は保持します');}
  return {source:{provider:s.provider,url:url.href,title:String(s.title||'').slice(0,240),race_date:s.race_date,venue:s.venue,race_number:number,...metadata,result_complete:complete},rows:rows.map(r=>({...r,...(complete?{status:data.rows.find(x=>x.horse_number===r.horse_number).status,finish_position:data.rows.find(x=>x.horse_number===r.horse_number).finish_position}:{}),confidence:null,conflicts:[]})),warnings:Array.isArray(data.warnings)?data.warnings.slice(0,10).map(w=>String(w).slice(0,300)):[]};
}
export async function fetchRaceCard({url,race,db,signal,createRace=false,refresh=false}){
  if(!refresh&&!String(url||'').trim())throw Error('出馬表のURLを入力してください');
  const session=await db.auth.getSession();if(session.error)throw session.error;const token=session.data?.session?.access_token;if(!token)throw Error('ログインし直してから取得してください');
  const controller=new AbortController(),abort=()=>controller.abort(),timer=setTimeout(abort,25000);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)controller.abort();
  try{
    const body=refresh?{mode:'refresh',race:{race_date:race.race_date,venue:race.venue,race_number:Number(race.race_number)}}:{url:String(url).trim(),...(createRace?{include_results:true}:{})};
    const response=await fetch('./api/race-card',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),signal:controller.signal,credentials:'same-origin',cache:'no-store'});
    if(response.status===404||!/application\/json/i.test(response.headers.get('content-type')||''))throw Error('URL取込の処理が配置されていません。apiフォルダーもGitHubへアップロードしてください');
    const data=await response.json();if(!response.ok){const error=Error(String(data.error||'出馬表を取得できませんでした').slice(0,500));error.status=response.status;throw error;}return validateSourceCard(data,race,{createRace,results:createRace||refresh});
  }catch(e){if(controller.signal.aborted)throw Error(signal?.aborted?'取得を中止しました。':'取得に時間がかかりすぎたため中止しました。時間を置いてお試しください');throw e;}
  finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);}
}
