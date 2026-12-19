export function fixture(){return {
  horses:[{id:'h1',name:'テスト馬A'},{id:'h2',name:'テスト馬B'},{id:'h3',name:'予想のみ'}],
  races:[{id:'r1',race_date:'2026-11-01',race_number:11,venue:'東京',name:'確定レース',finalized:true},{id:'r2',race_date:'2026-11-02',race_number:10,venue:'京都',name:'未確定',finalized:false},{id:'r3',race_date:'2026-12-01',race_number:1,venue:'東京',name:'全額返還',finalized:true}],
  race_entries:[{id:'e1',race_id:'r1',horse_id:'h1',horse_number:1,status:'finished',finish_position:1,jockey:'騎手A'},{id:'e2',race_id:'r1',horse_id:'h2',horse_number:2,status:'dnf',finish_position:null,jockey:'騎手B'},{id:'e3',race_id:'r1',horse_id:'h3',horse_number:3,status:'finished',finish_position:2},{id:'e4',race_id:'r2',horse_id:'h1',horse_number:1,status:'pending'},{id:'e5',race_id:'r3',horse_id:'h1',horse_number:1,status:'scratched'}],
  predictions:[{entry_id:'e1',mark:'◎'},{entry_id:'e3',mark:'◎'}],
  tickets:[{id:'t1',race_id:'r1',ticket_type:'単勝'},{id:'t2',race_id:'r1',ticket_type:'ワイド'},{id:'t3',race_id:'r2',ticket_type:'単勝'},{id:'t4',race_id:'r3',ticket_type:'単勝'}],
  ticket_combinations:[{id:'c1',race_id:'r1',ticket_id:'t1',amount:100,payout:400,refund:0,finalized:true},{id:'c2',race_id:'r1',ticket_id:'t2',amount:200,payout:0,refund:100,finalized:true},{id:'c3',race_id:'r2',ticket_id:'t3',amount:100,payout:99999,refund:0,finalized:false},{id:'c4',race_id:'r3',ticket_id:'t4',amount:100,payout:0,refund:100,finalized:true}],
  ticket_horses:[{combination_id:'c1',entry_id:'e1',position:1},{combination_id:'c2',entry_id:'e1',position:1},{combination_id:'c2',entry_id:'e2',position:2},{combination_id:'c3',entry_id:'e4',position:1},{combination_id:'c4',entry_id:'e5',position:1}]
};}
