'use strict';
const INFO='https://api.hyperliquid.xyz/info',WS='wss://api.hyperliquid.xyz/ws';
const $=s=>document.querySelector(s),canvas=$('#arena'),ctx=canvas.getContext('2d');
const DAY=86400000,IDLE_MS=10000;
const state={asset:'BTC',generation:0,liveSince:Date.now()-5000,price:0,priceAt:0,lastMidAt:0,levels:{},levelDay:Math.floor(Date.now()/DAY)*DAY,liveExtremes:new Map(),socket:null,pingTimer:null,pollGeneration:null,bias:'',playerY:.5,lastInput:Date.now(),auto:false,width:0,height:0,score:0,printCount:0,items:[],bursts:[],trades:[],mouthUntil:0,raf:0,retry:0,lastTradeAt:0,lastWsTradeAt:0,seen:new Set(),seenOrder:[],lastFrame:0,feedSource:'WAITING',paused:false,inspectToken:0};
const money=n=>n>=1000?'$'+n.toLocaleString('en-US',{maximumFractionDigits:2}):'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4});
const compactPrice=n=>n>=1e9?'$'+(n/1e9).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'B':n>=1e6?'$'+(n/1e6).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'M':n>=1e4?'$'+(n/1e3).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'K':money(n);
const qty=n=>Number(n||0).toLocaleString('en-US',{maximumFractionDigits:4});
async function post(payload){const r=await fetch(INFO,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json()}
const currentLeverage=new Map();
const riskScanner=createRiskScanner({
 fetchState:user=>post({type:'clearinghouseState',user}),
 shouldAlert:liquidationPrice=>Boolean(nearbyLevel(liquidationPrice)),
 onStatus:text=>{$('#risk-status').textContent=text},
 onAlert:alert=>{
  addLiquidation({...alert,coin:state.asset,price:alert.liquidationPrice,kind:'RISK'});
  addFeed({kind:'RISK',label:`IMMINENT ${alert.side}`,notional:alert.notional,price:alert.liquidationPrice,user:alert.user});
  spawn({user:alert.user,risk:true,kind:'RISK',label:`IMMINENT ${alert.side}`,notional:alert.notional,points:5,price:alert.liquidationPrice});
 }
});
const COLORS={LIQUIDATION:'#ff5a67',RISK:'#f4c96b',PROFIT:'#63e6be',LOSS:'#ff9f6b',OPEN:'#8fb8ff',CLOSE:'#c4cdc8'};
function spawn(item){if(!state.bias||!Number.isFinite(item.price)||item.price<=0)return;state.items.push({x:state.width+25,y:state.height/2,...item});state.items=state.items.slice(-100);const live=[...state.items];if(live.length>5){const[low]=live.sort((a,b)=>(a.points||0)-(b.points||0)||a.notional-b.notional);state.items=state.items.filter(i=>i!==low)}}
function addFeed(e){const feed=$('#event-feed');if(feed.querySelector('.empty'))feed.innerHTML='';const row=document.createElement(e.user?'a':'div');row.className='ev '+e.kind.toLowerCase();if(e.user){row.href='https://hyperdash.info/trader/'+e.user;row.target='_blank';row.rel='noopener noreferrer';row.title='Open this wallet\'s positions'}for(const[cls,text]of[['tag',e.label],['size',money(e.notional)],['px',e.price?'@ '+money(e.price):''],['wallet',e.user?e.user.slice(0,6)+'…'+e.user.slice(-4)+' ↗':''],['when',new Date(e.time||Date.now()).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})]]){const c=document.createElement('span');c.className=cls;c.textContent=text;row.append(c)}feed.prepend(row);while(feed.children.length>20)feed.lastChild.remove();return row}
async function addCurrentLeverage(row,event){
 try{
  const key=`${event.user}:${event.coin}`;
  let lookup=currentLeverage.get(key);
  if(!lookup||Date.now()-lookup.time>=30000){
   lookup={time:Date.now(),request:post({type:'clearinghouseState',user:event.user}).then(account=>{
    const position=account.assetPositions?.map(item=>item.position).find(item=>item?.coin===event.coin);
    return Number(position?.leverage?.value);
   })};
   currentLeverage.set(key,lookup);
  }
  const leverage=await lookup.request;
  if(Number.isFinite(leverage)&&leverage>0&&row.parentNode===$('#event-feed'))row.querySelector('.tag').textContent=`${event.label} ${qty(leverage)}x (current)`;
 }catch(error){console.warn(`Could not load current leverage for ${event.coin} position`,error)}
}
function nearbyLevel(price){
 const levels=[['Daily High','dh'],['Daily Open','dO'],['Daily Low','dl'],['Previous Day High','ph'],['Monday High','mh'],['Weekly Open','wo'],['Weekend High','wh'],['Weekend Open','wO'],['Weekend Low','wl']];
 const matches=levels.map(([name,key])=>({name,value:state.levels[key]})).filter(level=>Number.isFinite(level.value)&&level.value>0&&Math.abs(price-level.value)/level.value<=0.005);
 matches.sort((a,b)=>Math.abs(price-a.value)/a.value-Math.abs(price-b.value)/b.value);
 return matches[0];
}
function addLiquidation(e){
 if(e.kind!=='RISK'&&e.kind!=='EXCHANGE_LIQUIDATION'&&e.notional<50000)return;
 const level=nearbyLevel(e.price);
 if(e.kind==='RISK'&&!level)return;
 const feed=$('#liquidation-feed');if(feed.querySelector('.empty'))feed.innerHTML='';
 const row=document.createElement('div');row.className='liquidation-row '+e.side.toLowerCase()+(e.kind==='RISK'?' imminent':'')+(e.exchange?' exchange':'');
 if(e.exchange){
  const amount=Number.isFinite(e.notional)?compactPrice(e.notional):`${qty(e.quantity)} contracts`;
  const text=document.createElement('span');text.textContent=`${e.side==='LONG'?'🔴':'🟢'} ${e.exchange} #${e.coin} Liquidated ${e.side==='LONG'?'Long':'Short'}: ${amount} at ${compactPrice(e.price)}`;
  const time=document.createElement('time');time.dateTime=new Date(e.time).toISOString();time.textContent=new Date(e.time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  row.append(text,time);feed.prepend(row);while(feed.children.length>100)feed.lastChild.remove();return
 }
 const divisor=e.kind==='RISK'&&e.notional>=1000000?1000000:1000;
 const amount='$'+(e.notional/divisor).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+(divisor===1000000?'M':'K');
 const executionPrice=e.kind==='RISK'?compactPrice(e.price):money(e.price);
 const context=level?` (near current ${level.name} @ ${money(level.value)})`:'';
 const detail=e.kind==='RISK'?`Imminent ${e.side==='LONG'?'Long':'Short'} Liquidation: ${amount} at ${executionPrice}`:`Liquidated ${e.side==='LONG'?'Long':'Short'}: ${amount} at ${executionPrice}`;
 const text=document.createElement('span');text.textContent=`${e.kind==='RISK'?'⚠️ ':''}${e.side==='LONG'?'🔴':'🟢'} #${e.coin} ${detail}${context}`;
 if(e.kind==='RISK'){
  text.title=`Estimated liquidation price · ${e.distance.toFixed(2)}% from live reference · snapshot ${Math.floor((e.time-e.snapshotTime)/1000)}s old`;
  const referral=document.createElement('a');referral.href='https://app.hyperliquid.xyz/join/CR2140';referral.target='_blank';referral.rel='noopener noreferrer';referral.textContent='[HyperLiquid]';referral.setAttribute('aria-label','Open Hyperliquid using the referral link');
  row.append(text,referral);feed.prepend(row);while(feed.children.length>100)feed.lastChild.remove();return
 }
 const dash=document.createElement('a');dash.href='https://hyperdash.info/trader/'+e.user;dash.target='_blank';dash.rel='noopener noreferrer';dash.textContent='[dash]';dash.setAttribute('aria-label','Open liquidated wallet on Hyperdash');
 const chart=document.createElement('a');chart.href='https://app.hyperliquid.xyz/trade/'+encodeURIComponent(e.coin);chart.target='_blank';chart.rel='noopener noreferrer';chart.textContent='[chart]';chart.setAttribute('aria-label','Open market chart on Hyperliquid');
 const time=document.createElement('time');time.dateTime=new Date(e.time).toISOString();time.textContent=new Date(e.time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
 row.append(text,dash,chart,time);feed.prepend(row);while(feed.children.length>100)feed.lastChild.remove()
}
const classifier=createEventClassifier({
 fetchFills:(user,time)=>post({type:'userFillsByTime',user,startTime:Math.max(0,time-5000)}),
 onStatus:text=>{$('#event-status').textContent=text;$('#liquidation-status').textContent=text},
 onEvent:event=>{if(event.kind==='LIQUIDATION')addLiquidation(event);const row=addFeed(event);if(event.kind==='OPEN'&&event.user)addCurrentLeverage(row,event);spawn({user:event.user,event:true,kind:event.kind,label:event.label,notional:event.notional,points:event.points,price:event.price})}
});
const exchangeLiquidationFeeds=createExchangeLiquidationFeeds({
 onStatus:text=>{$('#exchange-liquidation-status').textContent=text},
 onEvent:event=>addLiquidation({...event,kind:'EXCHANGE_LIQUIDATION'})
});
function price(p){if(Number.isFinite(p)&&p>0){state.price=p;state.priceAt=Date.now();$('#market-price').textContent=money(p);draw()}}
function setStatus(text,live=false){$('#connection').textContent=text;$('#status-dot').classList.toggle('live',live)}
function setLevelValues(){for(const[id,key]of[['daily-high','dh'],['daily-open','dO'],['daily-low','dl'],['previous-high','ph'],['monday-high','mh'],['weekly-open','wo'],['weekend-high','wh'],['weekend-open','wO'],['weekend-low','wl']])$('#'+id).textContent=state.levels[key]?money(state.levels[key]):'—'}
function weekendStart(today){const day=new Date(today).getUTCDay();return today-((day+1)%7)*DAY}
function weekStart(today){return today-((new Date(today).getUTCDay()+6)%7)*DAY}
function buildLevels(candles){
 const today=Math.floor(Date.now()/DAY)*DAY,saturday=weekendStart(today);
 const valid=candles.filter(c=>Number.isFinite(c.t)&&c.t%DAY===0&&c.t<=today&&[c.o,c.h,c.l].every(v=>Number.isFinite(v)&&v>0)&&c.h>=c.l).sort((a,b)=>a.t-b.t);
 const adjusted=valid.map(c=>{const live=state.liveExtremes.get(c.t);return live?{...c,h:Math.max(c.h,live.high),l:Math.min(c.l,live.low)}:c});
 const daily=adjusted.find(c=>c.t===today),previous=adjusted.find(c=>c.t===today-DAY),monday=adjusted.find(c=>c.t===weekStart(today)),weekend=adjusted.filter(c=>c.t>=saturday&&c.t<saturday+2*DAY);
 const completeWeekend=weekend.some(c=>c.t===saturday)&&(today===saturday||weekend.some(c=>c.t===saturday+DAY));
 state.levelDay=today;
 state.levels={dh:daily?.h,dO:daily?.o,dl:daily?.l,ph:previous?.h,mh:monday?.h,wo:monday?.o,wh:completeWeekend?Math.max(...weekend.map(c=>c.h)):undefined,wO:weekend.find(c=>c.t===saturday)?.o,wl:completeWeekend?Math.min(...weekend.map(c=>c.l)):undefined};
 setLevelValues();draw()
}
function updateTradeLevels(px,time){
 const today=Math.floor(Date.now()/DAY)*DAY,day=Math.floor(time/DAY)*DAY;
 if(day!==today)return;
 const previous=state.liveExtremes.get(day);
 state.liveExtremes.set(day,{high:previous?Math.max(previous.high,px):px,low:previous?Math.min(previous.low,px):px});
 if(state.levelDay!==today){rollLevelDay();return}
 if(Number.isFinite(state.levels.dh))state.levels.dh=Math.max(state.levels.dh,px);
 if(Number.isFinite(state.levels.dl))state.levels.dl=Math.min(state.levels.dl,px);
 if(day===weekStart(today)&&Number.isFinite(state.levels.mh))state.levels.mh=Math.max(state.levels.mh,px);
 if(day===weekendStart(today)||day===weekendStart(today)+DAY){
  if(Number.isFinite(state.levels.wh))state.levels.wh=Math.max(state.levels.wh,px);
  if(Number.isFinite(state.levels.wl))state.levels.wl=Math.min(state.levels.wl,px)
 }
 setLevelValues()
}
function rollLevelDay(){
 const today=Math.floor(Date.now()/DAY)*DAY;
 if(state.levelDay===today)return;
 state.levelDay=today;state.levels.dh=state.levels.dO=state.levels.dl=state.levels.ph=undefined;
 if(today===weekStart(today))state.levels.mh=state.levels.wo=undefined;
 if(new Date(today).getUTCDay()===6)state.levels.wh=state.levels.wO=state.levels.wl=undefined;
 for(const day of state.liveExtremes.keys())if(day<Math.min(weekendStart(today),today-DAY,weekStart(today)))state.liveExtremes.delete(day);
 setLevelValues();loadCandles()
}
async function loadCandles(){
 const generation=state.generation,asset=state.asset;
 try{const end=Date.now(),data=await post({type:'candleSnapshot',req:{coin:asset,interval:'1d',startTime:end-35*86400000,endTime:end}});
  if(generation!==state.generation)return;
  if(!Array.isArray(data)||!data.length)throw Error('No candles');
  buildLevels(data.map(c=>({t:+c.t,o:+c.o,h:+c.h,l:+c.l,c:+c.c})));
  $('#updated').textContent='UPDATED '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  $('#data-note').textContent='UTC Hyperliquid perp candles: previous day is yesterday; Monday high and weekly open come from the current week’s Monday. Weekend is Saturday and Sunday. Current-day highs and lows include observed live trades.';
 }catch(e){if(generation!==state.generation)return;$('#updated').textContent='CANDLE DATA UNAVAILABLE';$('#data-note').textContent=`Could not load live levels (${e.message}).`}
}
async function loadContext(){
 const generation=state.generation,asset=state.asset;
 try{const[meta,contexts]=await post({type:'metaAndAssetCtxs'});
  if(generation!==state.generation)return;
  const i=meta.universe.findIndex(a=>a.name===asset);
  if(i<0||!contexts[i])throw Error('Perpetual market not found');
  const oi=Number(contexts[i].openInterest);
  $('#open-interest').textContent=Number.isFinite(oi)?qty(oi):'Unavailable';
  $('#oi-unit').textContent=`${asset} contracts`;
  riskScanner.setMark(Number(contexts[i].markPx));
  if(Date.now()-state.lastMidAt>15000)price(Number(contexts[i].markPx));
 }catch(error){if(generation!==state.generation)return;$('#open-interest').textContent='Unavailable';console.warn('Hyperliquid market context unavailable',error)}
}
function renderFlow(){const cutoff=Date.now()-60000;state.trades=state.trades.filter(t=>t.time>=cutoff);let buy=0,sell=0,bc=0,sc=0;for(const t of state.trades){if(t.side==='B'){buy+=t.notional;bc++}else{sell+=t.notional;sc++}}$('#buy-flow').textContent=money(buy);$('#sell-flow').textContent=money(sell);$('#buy-count').textContent=`${bc} trade${bc===1?'':'s'}`;$('#sell-count').textContent=`${sc} trade${sc===1?'':'s'}`;if(!state.lastTradeAt){$('#flow-updated').textContent=state.feedSource==='REST'?'REST POLL · WAITING FOR TRADES':state.socket?.readyState===WebSocket.OPEN?'CONNECTED · WAITING FOR TRADES':'WAITING FOR CONNECTION'}else if(Date.now()-state.lastTradeAt>12000){$('#flow-updated').textContent=`${state.feedSource} · NO NEW TRADES`}}
function tradeId(t){return String(t.tid??t.matchId??t.hash??`${t.coin}:${t.side}:${t.px}:${t.sz}:${t.time??t.ts??''}`)}
function receiveTrades(data,source){
 if(!Array.isArray(data))return;
 let accepted=0;
 for(const t of data){
  if(!t||t.coin!==state.asset||!['B','A'].includes(t.side))continue;
  const px=Number(t.px),sz=Number(t.sz),time=Number(t.time??t.ts);
  if(!Number.isFinite(px)||!Number.isFinite(sz)||!(px>0&&sz>0)||!Number.isFinite(time)||time<Math.max(state.liveSince,Date.now()-15000))continue;
  riskScanner.addUsers(t.users,px*sz);
  const id=tradeId(t);if(state.seen.has(id))continue;
  state.seen.add(id);state.seenOrder.push(id);if(state.seenOrder.length>10000)state.seen.delete(state.seenOrder.shift());
  const side=t.side==='B'?'B':'S',trade={side,price:px,size:sz,notional:px*sz,time};
  state.trades.push(trade);updateTradeLevels(px,time);
  classifier.add({tid:t.tid,coin:t.coin,side:t.side,price:px,notional:trade.notional,time,users:t.users});
  accepted++;
 }
 if(!accepted)return;
 state.feedSource=source;state.lastTradeAt=Date.now();if(source==='WS')state.lastWsTradeAt=state.lastTradeAt;
 state.printCount+=accepted;$('#prints').textContent=String(state.printCount);
 state.items=state.items.slice(-100);renderFlow();renderFeed();
 $('#flow-updated').textContent=`${source} · ${new Date(state.lastTradeAt).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})}`;draw();
}
function renderFeed(){const feed=$('#flow-feed');feed.innerHTML=state.trades.slice(-12).reverse().map(t=>`<span class="print ${t.side==='B'?'buy':'sell'}">${t.side==='B'?'BUY':'SELL'} · ${qty(t.size)} ${state.asset} · ${money(t.price)}</span>`).join('')||'<span>Waiting for real trade prints…</span>'}
async function pollRecentTrades(){
 const generation=state.generation,asset=state.asset;
 if(state.pollGeneration===generation||(state.socket?.readyState===WebSocket.OPEN&&Date.now()-state.lastWsTradeAt<12000))return;
 state.pollGeneration=generation;
 try{const data=await post({type:'recentTrades',coin:asset});if(generation===state.generation)receiveTrades(data,'REST')}
 catch(error){if(generation===state.generation){$('#flow-updated').textContent='TRADE FEED UNAVAILABLE';console.warn('Hyperliquid recent-trades poll failed',error)}}
 finally{if(state.pollGeneration===generation)state.pollGeneration=null}
}
function connect(){
 clearInterval(state.pingTimer);
 if(state.socket){state.socket.onclose=null;state.socket.close()}
 const generation=state.generation;
 const retry=()=>{const delay=Math.min(30000,1000*2**state.retry++);setTimeout(()=>{if(generation===state.generation)connect()},delay)};
 try{
  const ws=new WebSocket(WS);state.socket=ws;setStatus('CONNECTING');
  ws.onopen=()=>{
   if(generation!==state.generation||state.socket!==ws)return;
   state.retry=0;setStatus('CONNECTED',true);
   ws.send(JSON.stringify({method:'subscribe',subscription:{type:'allMids'}}));
   ws.send(JSON.stringify({method:'subscribe',subscription:{type:'trades',coin:state.asset}}));
   state.pingTimer=setInterval(()=>{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({method:'ping'}))},30000);
   renderFlow();
  };
  ws.onmessage=e=>{
   if(generation!==state.generation||state.socket!==ws)return;
   try{const m=JSON.parse(e.data);if(m.channel==='allMids'&&m.data?.mids?.[state.asset]){state.lastMidAt=Date.now();riskScanner.setMark(Number(m.data.mids[state.asset]));price(Number(m.data.mids[state.asset]))}else if(m.channel==='trades')receiveTrades(m.data,'WS');else if(m.channel==='error'){setStatus('STREAM ERROR');console.warn('Hyperliquid stream error',m.data)}}catch(error){console.warn('Could not parse Hyperliquid message',error)}
  };
  ws.onerror=()=>{if(state.socket===ws)setStatus('RECONNECTING')};
  ws.onclose=()=>{if(state.socket!==ws)return;clearInterval(state.pingTimer);setStatus('RECONNECTING');retry()};
 }catch(error){state.socket=null;setStatus('OFFLINE');console.warn('Hyperliquid WebSocket unavailable',error);retry()}
}
function resize(){const r=canvas.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(r.width*dpr);canvas.height=Math.round(r.height*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);state.width=r.width;state.height=r.height;draw()}
function getRange(){const vals=[state.price,...Object.values(state.levels).filter(Number.isFinite),...state.items.map(i=>i.price)].filter(n=>n>0);if(!vals.length)return[0,100];let low=Math.min(...vals),high=Math.max(...vals);if(high===low){low*=.99;high*=1.01}const pad=(high-low)*.15;return[low-pad,high+pad]}
function placePellets(){const[lo,hi]=getRange(),height=Math.max(1,state.height-70);for(const item of state.items)if(Number.isFinite(item.price))item.y=48+(hi-item.price)/(hi-lo)*height}
function drawCharacter(x,y,now){
 const bull=state.bias==='bull',incoming=state.items.some(i=>i.x>x+10&&i.x-x<260&&Math.abs(i.y-y)<60),open=incoming||now<state.mouthUntil;
 ctx.save();ctx.translate(x,y);ctx.scale(.72,.72);ctx.lineJoin='round';ctx.lineWidth=2;
 ctx.fillStyle=bull?'#91b94b':'#b88a61';ctx.strokeStyle=bull?'#d4e49a':'#e0cba6';
 if(bull){
  ctx.beginPath();ctx.moveTo(-15,-16);ctx.lineTo(-24,-31);ctx.lineTo(-5,-21);ctx.closePath();ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.moveTo(5,-21);ctx.lineTo(22,-31);ctx.lineTo(15,-13);ctx.closePath();ctx.fill();ctx.stroke();
 }else{
  ctx.beginPath();ctx.arc(-15,-18,7,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.arc(11,-20,7,0,Math.PI*2);ctx.fill();ctx.stroke();
 }
 ctx.beginPath();if(open){ctx.moveTo(0,0);ctx.arc(0,0,24,.4,Math.PI*2-.4);ctx.closePath()}else ctx.arc(0,0,24,0,Math.PI*2);ctx.fill();ctx.stroke();
 ctx.fillStyle='#111915';ctx.beginPath();ctx.arc(-5,-10,2.5,0,Math.PI*2);ctx.arc(8,-10,2.5,0,Math.PI*2);ctx.fill();
 if(!open){ctx.strokeStyle='#111915';ctx.lineWidth=2;ctx.beginPath();ctx.arc(1,1,9,.2,Math.PI-.2);ctx.stroke()}
 ctx.restore();
}
function draw(){const w=state.width,h=state.height;if(!w||!h)return;ctx.clearRect(0,0,w,h);ctx.fillStyle='#091310';ctx.fillRect(0,0,w,h);const compact=w<500,labelWidth=compact?62:82,pad={l:18,r:labelWidth,t:48,b:22},cw=Math.max(40,w-pad.l-pad.r),ch=h-pad.t-pad.b,[lo,hi]=getRange(),y=p=>pad.t+(hi-p)/(hi-lo)*ch;ctx.strokeStyle='#a6f36b0d';for(let i=0;i<6;i++){const yy=pad.t+i*ch/5;ctx.beginPath();ctx.moveTo(pad.l,yy);ctx.lineTo(w-pad.r,yy);ctx.stroke()}
 const raw=[['dh','Daily High','#63e6be'],['dO','Daily Open','#63e6be'],['dl','Daily Low','#63e6be'],['ph','Prev Day High','#63e6be'],['mh','Monday High','#f4c96b'],['wo','Weekly Open','#f4c96b'],['wh','Weekend High','#f4c96b'],['wO','Weekend Open','#f4c96b'],['wl','Weekend Low','#f4c96b']].filter(([key])=>Number.isFinite(state.levels[key])&&state.levels[key]>=lo&&state.levels[key]<=hi).map(([key,label,color])=>({key,label:`${label}: ${money(state.levels[key])}`,color,y:y(state.levels[key])})).sort((a,b)=>a.y-b.y);
 const groups=[];for(const level of raw){let group=groups.at(-1);if(!group||Math.abs(level.y-group.center)>11){group={center:level.y,levels:[]};groups.push(group)}group.levels.push(level);group.center=group.levels.reduce((sum,item)=>sum+item.y,0)/group.levels.length}
 for(const group of groups){group.levels.forEach((level,index)=>{ctx.strokeStyle='#ffffff77';ctx.lineWidth=1.5;ctx.setLineDash(level.key[0]==='w'?[5,4]:[]);ctx.beginPath();ctx.moveTo(pad.l,level.y);ctx.lineTo(w-pad.r,level.y);ctx.stroke();ctx.setLineDash([]);const labelY=group.center+(index%2===0?-8:12),font=compact?7:8;ctx.font=`500 ${font}px "DM Mono", monospace`;const text=level.label,textW=ctx.measureText(text).width,edgePad=4;const slotLeft=pad.l+index*(cw/group.levels.length),slotRight=pad.l+(index+1)*(cw/group.levels.length);let x=Math.max(slotLeft+edgePad,Math.min(slotRight-textW-edgePad,slotLeft+(slotRight-slotLeft-textW)/2));if(textW+edgePad*2>slotRight-slotLeft)x=index%2===0?pad.l+edgePad:w-pad.r-textW-edgePad;ctx.fillStyle='#07100fdd';ctx.fillRect(x-3,labelY-font+1,textW+6,font+3);ctx.fillStyle=level.color;ctx.fillText(text,x,labelY);})}
 if(state.price){const yy=y(state.price);ctx.setLineDash([3,5]);ctx.strokeStyle='#eff6ee88';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad.l,yy);ctx.lineTo(w-pad.r,yy);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#eef5ef';ctx.font='10px "DM Mono", monospace';ctx.fillText(money(state.price),pad.l+3,Math.max(pad.t+12,yy-6))}
 const px=pad.l+Math.min(cw*.16,72),py=pad.t+state.playerY*ch;drawCharacter(px,py,performance.now());for(const item of state.items){ctx.save();ctx.fillStyle=COLORS[item.kind]||'#f4c96b';ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=8;ctx.beginPath();ctx.arc(item.x,item.y,5+Math.min(5,Math.log10(item.notional+1)),0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;ctx.font=`${compact?7:8}px "DM Mono", monospace`;ctx.fillText(`${item.label||'RISK'} ${money(item.notional)}`,item.x+9,item.y+3);ctx.restore()}for(const burst of state.bursts){ctx.save();ctx.globalAlpha=burst.life/.45;ctx.fillStyle=burst.color;for(let i=0;i<8;i++){const angle=i*Math.PI/4,distance=(.45-burst.life)*85;ctx.beginPath();ctx.arc(burst.x+Math.cos(angle)*distance,burst.y+Math.sin(angle)*distance,2.5,0,Math.PI*2);ctx.fill()}ctx.restore()}if(!state.items.length){ctx.fillStyle='#718078';ctx.font='10px "DM Mono", monospace';ctx.fillText(state.bias?'Waiting for a liquidation, risk alert, or position event…':'Choose Bull or Bear to guide the character',pad.l+10,h-pad.b-12)}}
function roundLabel(){ $('#round-label').textContent=state.paused?'PAUSED · POSITION CHECK':state.bias?`${state.bias.toUpperCase()} · ${state.auto?'AUTO · CHASING PELLETS':'MANUAL'}`:'SELECT A SIDE' }
function manualInput(){state.lastInput=Date.now();state.auto=false;roundLabel()}
function updateAutoplay(dt=0){
 const active=Date.now()-state.lastInput>=IDLE_MS&&state.price>0&&Date.now()-state.priceAt<30000;
 if(active&&!state.bias)chooseBias('bull',false);
 if(state.auto!==active){state.auto=active;roundLabel()}
 if(active){const[lo,hi]=getRange(),height=Math.max(1,state.height-70),labelWidth=state.width<500?62:82,playerX=18+Math.min(Math.max(40,state.width-18-labelWidth)*.16,72);const target=state.items.filter(i=>i.x>=playerX-25).sort((a,b)=>a.x-b.x)[0];const desired=target?(target.y-48)/height:(hi-state.price)/(hi-lo),delta=Math.max(-180*dt/height,Math.min(180*dt/height,desired-state.playerY));state.playerY=Math.max(0,Math.min(1,state.playerY+delta))}
}
function animate(now){if(state.paused){state.lastFrame=now;state.raf=requestAnimationFrame(animate);return}const dt=state.lastFrame?Math.min((now-state.lastFrame)/1000,.05):0;state.lastFrame=now;placePellets();updateAutoplay(dt);const padL=18,labelWidth=state.width<500?62:82,cw=Math.max(40,state.width-padL-labelWidth),playerX=padL+Math.min(cw*.16,72),playerY=48+state.playerY*Math.max(1,state.height-70);for(const burst of state.bursts)burst.life-=dt;state.bursts=state.bursts.filter(b=>b.life>0);for(const item of state.items){item.x-=110*dt;if(state.bias&&item.x<=playerX+24&&item.x>=playerX-25&&Math.abs(item.y-playerY)<34){state.score+=item.points||(item.risk?5:1);$('#score').textContent=String(state.score).padStart(4,'0');state.mouthUntil=now+300;state.bursts.push({x:item.x,y:item.y,life:.45,color:COLORS[item.kind]||'#f4c96b'});item.caught=true}else if(item.x<playerX-45){item.missed=true}}state.items=state.items.filter(i=>!i.missed&&!i.caught&&i.x>-150);draw();state.raf=requestAnimationFrame(animate)}
function chooseBias(b,manual=true){state.bias=b;if(manual)manualInput();document.querySelectorAll('.bias').forEach(button=>{const selected=button.dataset.bias===b;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected))});roundLabel();$('#arena-message').textContent='Red: liquidation (+10). Amber: sampled risk (+5). Others +2–3. Double-tap a pellet to check its wallet.';draw()}
function move(dir){if(state.paused)return;manualInput();state.playerY=Math.max(.08,Math.min(.92,state.playerY+dir*.08));draw()}
document.querySelectorAll('.asset').forEach(button=>button.addEventListener('click',()=>{
 if(button.dataset.asset===state.asset)return;
 document.querySelectorAll('.asset').forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button))});
 state.asset=button.dataset.asset;state.generation++;state.liveSince=Date.now()-5000;
 riskScanner.reset(state.asset);classifier.reset();exchangeLiquidationFeeds.setAsset(state.asset);setPaused(false);
 state.items=[];state.bursts=[];state.trades=[];state.seen.clear();state.seenOrder=[];
 state.price=0;state.priceAt=0;state.lastMidAt=0;state.levels={};state.levelDay=Math.floor(Date.now()/DAY)*DAY;state.liveExtremes.clear();state.lastTradeAt=0;state.lastWsTradeAt=0;state.feedSource='WAITING';state.score=0;state.printCount=0;
 $('#market-price').textContent='—';$('#open-interest').textContent='—';$('#updated').textContent='Loading candles';
 $('#liquidation-feed').innerHTML='<span class="empty">Waiting for confirmed liquidations in the selected market.</span>';
 $('#score').textContent='0000';$('#prints').textContent='0';$('#flow-updated').textContent='Waiting for trades';
 setLevelValues();renderFeed();renderFlow();connect();pollRecentTrades();loadCandles();loadContext();
}));document.querySelectorAll('.bias').forEach(button=>button.addEventListener('click',()=>chooseBias(button.dataset.bias)));document.addEventListener('keydown',e=>{if(e.key==='Escape'&&state.paused){setPaused(false);return}if(state.paused)return;if(['ArrowUp','w','W'].includes(e.key)){e.preventDefault();move(-1)}if(['ArrowDown','s','S'].includes(e.key)){e.preventDefault();move(1)}});document.querySelectorAll('[data-move]').forEach(button=>button.addEventListener('pointerdown',e=>{e.preventDefault();move(button.dataset.move==='up'?-1:1)}));function setPaused(on){state.paused=on;if(!on){$('#position-card').hidden=true;state.inspectToken++;manualInput()}roundLabel()}
async function inspect(item){
 const token=++state.inspectToken,card=$('#position-card'),short=item.user.slice(0,6)+'…'+item.user.slice(-4);
 setPaused(true);state.inspectToken=token;card.hidden=false;
 const head=`<h3>${item.label||'EVENT'} · ${short}</h3>`,link=`<a href="https://hyperdash.info/trader/${item.user}" target="_blank" rel="noopener noreferrer">Open on Hyperdash ↗</a>`,close='<button id="resume-btn" type="button">RESUME</button>';
 card.innerHTML=head+'<p>Loading live positions…</p><div class="pc-actions">'+link+close+'</div>';
 $('#resume-btn').onclick=()=>setPaused(false);
 try{const s=await post({type:'clearinghouseState',user:item.user});if(token!==state.inspectToken)return;
  const rows=(s.assetPositions||[]).map(r=>r.position).filter(p=>Number(p.szi)!==0).map(p=>{const sz=Number(p.szi);return `<tr><td>${p.coin}</td><td class="${sz>0?'long':'short'}">${sz>0?'LONG':'SHORT'}</td><td>${qty(Math.abs(sz))}</td><td>${money(Number(p.entryPx))}</td><td>${Number(p.liquidationPx)>0?money(Number(p.liquidationPx)):'—'}</td><td>${money(Number(p.unrealizedPnl))}</td></tr>`}).join('');
  card.innerHTML=head+`<p>Account value ${money(Number(s.marginSummary?.accountValue||0))} · live snapshot, liquidation prices are estimates</p>`+(rows?`<table><thead><tr><th>COIN</th><th>SIDE</th><th>SIZE</th><th>ENTRY</th><th>LIQ</th><th>UPNL</th></tr></thead><tbody>${rows}</tbody></table>`:'<p>No open perp positions (it may have just closed).</p>')+'<div class="pc-actions">'+link+close+'</div>';
  $('#resume-btn').onclick=()=>setPaused(false)
 }catch(e){if(token!==state.inspectToken)return;card.innerHTML=head+`<p>Could not load positions (${e.message}).</p><div class="pc-actions">`+link+close+'</div>';$('#resume-btn').onclick=()=>setPaused(false)}
}
function pelletAt(e){const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let best=null,bd=34;for(const i of state.items){if(!i.user)continue;const d=Math.hypot(i.x-x,i.y-y);if(d<bd){bd=d;best=i}}return best}
let dragging=false;let lastTap=0;canvas.addEventListener('pointerdown',e=>{if(state.paused)return;const t=performance.now(),p=pelletAt(e);if(p&&t-lastTap<500){lastTap=0;inspect(p);return}lastTap=t;dragging=true;canvas.setPointerCapture(e.pointerId);setFromPointer(e)});canvas.addEventListener('pointermove',e=>{canvas.style.cursor=pelletAt(e)?'pointer':'';if(dragging&&!state.paused)setFromPointer(e)});canvas.addEventListener('pointerup',()=>dragging=false);canvas.addEventListener('pointercancel',()=>dragging=false);function setFromPointer(e){manualInput();const r=canvas.getBoundingClientRect();state.playerY=Math.max(.08,Math.min(.92,(e.clientY-r.top-48)/(r.height-70)));draw()}
riskScanner.reset(state.asset);exchangeLiquidationFeeds.start(state.asset);new ResizeObserver(resize).observe(canvas);resize();connect();pollRecentTrades();loadCandles();loadContext();setInterval(pollRecentTrades,3000);setInterval(loadCandles,300000);setInterval(loadContext,15000);setInterval(()=>{rollLevelDay();renderFlow()},1000);setInterval(()=>{riskScanner.tick();classifier.tick()},1000);classifier.reset();animate();
