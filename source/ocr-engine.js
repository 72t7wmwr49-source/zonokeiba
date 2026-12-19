// Pinned engine; images remain in the browser. Language data is downloaded on first use.
export const OCR_VERSION='6.0.1';
let libraryPromise;
export async function loadOcr(){
  if(window.Tesseract)return window.Tesseract;
  if(!libraryPromise)libraryPromise=new Promise((resolve,reject)=>{
    const script=document.createElement('script');let settled=false;
    const fail=()=>{if(settled)return;settled=true;clearTimeout(timer);script.remove();reject(Error('文字認識を準備できませんでした。通信状態を確認して再試行してください。'));};
    const timer=setTimeout(fail,30000);
    script.src=`https://cdn.jsdelivr.net/npm/tesseract.js@${OCR_VERSION}/dist/tesseract.min.js`;
    script.onload=()=>{if(settled)return;if(!window.Tesseract)return fail();settled=true;clearTimeout(timer);resolve(window.Tesseract);};script.onerror=fail;document.head.append(script);
  }).catch(e=>{libraryPromise=null;throw e;});
  return libraryPromise;
}
export async function resizeRosterImage(file){
  const url=URL.createObjectURL(file),image=new Image();
  try{image.src=url;await image.decode();const w=image.naturalWidth,h=image.naturalHeight;
    if(!w||!h||w*h>80000000)throw Error('画像が大きすぎるか開けません。出馬表を数枚に分けてください。');
    const scale=Math.min(2,1800/w,Math.sqrt(10000000/(w*h))),canvas=document.createElement('canvas');canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
    const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);return canvas;
  }finally{URL.revokeObjectURL(url);}
}
export async function createRosterWorker(logger){
  const engine=await loadOcr();
  const pending=engine.createWorker('jpn+eng',1,{workerPath:`https://cdn.jsdelivr.net/npm/tesseract.js@${OCR_VERSION}/dist/worker.min.js`,corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0',logger});
  let timer;
  try{return await Promise.race([pending,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('認識データの準備に時間がかかっています。通信状態を確認して再試行してください。')),120000);})]);}
  catch(e){pending.then(w=>w.terminate()).catch(()=>{});throw e;}finally{clearTimeout(timer);}
}
