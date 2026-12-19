// Values and target cell classes inspected on the live public pages, 2026-12-15.
// This fixture reconstructs only the relevant DOM cells. It is not a raw HTTP capture.
export const NK_URL='https://race.netkeiba.com/race/shutuba.html?race_id=202506050811';
export const JRA_URL='https://jra.jp/datafile/seiseki/g1/arima/result/arima2025.html';
export const observedRows=[
 [1,1,'エキサイトバイオ','牡3','荻野極','荻野 極'],
 [2,1,'シンエンペラー','牡4','坂井','坂井 瑠星'],
 [3,2,'ジャスティンパレス','牡6','団野','団野 大成'],
 [4,2,'ミュージアムマイル','牡3','Ｃデムーロ','C.デムーロ'],
 [5,3,'レガレイラ','牝4','ルメール','C.ルメール'],
 [6,3,'メイショウタバル','牡4','武豊','武 豊'],
 [7,4,'サンライズジパング','牡4','鮫島駿','鮫島 克駿'],
 [8,4,'シュヴァリエローズ','牡7','北村友','北村 友一'],
 [9,5,'ダノンデサイル','牡4','戸崎圭','戸崎 圭太'],
 [10,5,'コスモキュランダ','牡4','横山武','横山 武史'],
 [11,6,'ミステリーウェイ','セ7','松本','松本 大輝'],
 [12,6,'マイネルエンペラー','牡5','丹内','丹内 祐次'],
 [13,7,'アドマイヤテラ','牡4','川田','川田 将雅'],
 [14,7,'アラタ','牡8','大野','大野 拓弥'],
 [15,8,'エルトンバローズ','牡5','西村淳','西村 淳也'],
 [16,8,'タスティエーラ','牡5','松山','松山 弘平'],
];
export const netkeibaHtml='<html><head><meta charset="UTF-8"><title>有馬記念(G1) 出馬表 | 2025年12月28日 中山11R レース情報(JRA) - netkeiba</title></head><body><div class="RaceData02">5回 中山 8日目 16頭</div><table class="Shutuba_Table"><tbody>'+observedRows.map(([n,g,name,age,rider])=>`<tr class="HorseList"><td class="Waku${g} Txt_C">${g}</td><td class="Umaban${g} Txt_C">${n}</td><td class="HorseInfo"><a href="https://db.netkeiba.com/horse/2022000000" title="${name}">${name}</a></td><td class="Barei Txt_C">${age}</td><td class="Jockey"><a href="https://db.netkeiba.com/jockey/result/recent/00000/">${rider}</a></td></tr>`).join('')+'</tbody></table></body></html>';
const resultOrder=[4,10,9,5,7,16,3,1,12,8,13,15,6,2,14,11];
export const jraHtml='<html><head><meta charset="UTF-8"><title>2025年 有馬記念 JRA</title></head><body><table class="basic narrow-xy striped"><caption><div class="race_header"><div class="date">2025年12月28日（日曜）5回中山8日</div><img alt="11レース" src="/JRADB/img/race_number_main/race_num_11.png"></div></caption><thead><tr><th class="place">着順</th><th class="waku">枠</th><th class="num">馬<br>番</th><th class="horse">馬名</th><th class="age">性齢</th><th class="jockey">騎手名</th></tr></thead><tbody>'+resultOrder.map((n,i)=>{const [,g,name,age,,rider]=observedRows[n-1];return `<tr><td class="place">${i+1}</td><td class="waku"><img alt="枠${g}${['白','黒','赤','青','黄','緑','橙','桃'][g-1]}" src="/JRADB/img/waku/${g}.png"></td><td class="num">${n}</td><td class="horse">${n===2?'<img alt="マルガイ" src="/mark.png">':''}${name}${n===10?'<img alt="ブリンカー着用" src="/blinker.png">':''}</td><td class="age">${n===11?'せん7':age}</td><td class="jockey">${rider}</td></tr>`;}).join('')+'</tbody></table></body></html>';
