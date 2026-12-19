import {fetchRaceCard} from './url-core.js';
import {esc,normalize} from './core.js';

// A single action creates the race and roster in one database transaction.
export function createRaceUrlRegistration({db,getModel,run,goto,refresh}){
  let url='',loading=false,status='',generation=0,controller=null,pending=null;
  function reset(){generation++;controller?.abort();controller=null;url='';loading=false;status='';pending=null;}
  function render(){return `<section class="url-race-register"><h2>出馬表URLから自動登録</h2><p class="note">URLを読み込むと、日付・会場・レース名・芝／ダート・距離と出走馬をまとめて保存します。掲載済みの性齢・騎手・人気・単勝オッズも取り込みます。</p><form data-url-register><label>JRA・netkeibaの出馬表URL<input id="race-register-url" type="url" required value="${esc(url)}" placeholder="https://www.jra.go.jp/keiba/g1/cc/syutsuba.html" ${loading?'disabled':''}></label><button class="primary" ${loading?'disabled':''}>${loading?'取得・登録中…':'URLを読み込んで登録'}</button>${loading?'<button type="button" data-url-race="cancel">取得を中止</button>':''}</form><p role="status" id="race-register-progress">${esc(status)}</p><small>同じ日付・会場・レース番号は重複登録しません。未掲載のオッズや馬場状態は空欄で保持します。購入馬券・払戻・返還は自分で入力します。</small></section>`;}
  function change(e){if(e.target.id!=='race-register-url')return;url=e.target.value;pending=null;status='';}
  function click(button){if(button.dataset.urlRace!=='cancel')return false;if(loading&&controller){generation++;controller.abort();controller=null;loading=false;status='取得を中止しました。';refresh();}return true;}
  async function save(card,request){
    const m=getModel(),existing=m.races.find(r=>r.race_date===card.source.race_date&&r.venue===card.source.venue&&Number(r.race_number)===card.source.race_number);
    const rows=card.rows.map(row=>{const exact=existing&&m.entries.find(e=>e.race_id===existing.id&&e.horse_number===row.horse_number),known=exact?m.horseBy.get(exact.horse_id):null,candidates=m.horses.filter(h=>!h.is_provisional&&normalize(h.name)===normalize(row.name)&&(!h.birth_year||!row.age||Number(h.birth_year)===Number(card.source.race_date.slice(0,4))-row.age));return {...row,...(known&&!known.is_provisional?{horse_id:known.id}:candidates.length===1?{horse_id:candidates[0].id}:{})};});
    await run(async()=>{
      const {data,error}=await db.rpc('save_keiba_url_v8',{p_request:request,p_source:card.source,p_entries:rows,p_race:existing?.id||null,p_results:card.source.result_complete===true});if(error)throw error;
      if(!data?.race_id)throw Error('保存結果を確認できません。もう一度登録すると保存済みか確認できます。');
      const id=data.race_id;reset();goto('race/'+id);
    },`レース情報と${rows.length}頭を保存しました。人気・オッズ ${rows.filter(r=>r.odds!==null&&r.popularity!==null).length}/${rows.length}頭。${card.warnings.join(' ')}`);
  }
  async function read(){
    if(loading)return;const token=++generation,operation=new AbortController();controller=operation;loading=true;status='出馬表とレース情報を取得しています…';refresh();
    try{
      if(!pending)pending={card:await fetchRaceCard({url,db,signal:operation.signal,createRace:true}),request:crypto.randomUUID()};
      if(token!==generation)return;
      status=pending.card.source.race_date+' '+pending.card.source.venue+pending.card.source.race_number+'R '+pending.card.source.name+' / '+pending.card.rows.length+'頭を保存しています…';refresh();
      // Cancellation applies to the read phase. A started database transaction must finish.
      controller=null;await save(pending.card,pending.request);
      if(token===generation)status='登録を完了できませんでした。上の案内を確認して再試行してください。';
    }catch(e){if(token===generation)status=e.message||'取得できませんでした。既存の記録は保持しています。';}
    finally{if(token===generation){loading=false;controller=null;refresh();}}
  }
  return {render,change,click,read,reset};
}
