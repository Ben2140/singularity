'use strict';
const INFO='https://api.hyperliquid.xyz/info',WS='wss://api.hyperliquid.xyz/ws';
const $=s=>document.querySelector(s),canvas=$('#arena'),ctx=canvas.getContext('2d');
const DAY=86400000,GRAVITY=900,FLAP_VELOCITY=-300;
const state={asset:'BTC',generation:0,liveSince:Date.now()-5000,price:0,priceAt:0,lastMidAt:0,levels:{},levelDay:Math.floor(Date.now()/DAY)*DAY,liveExtremes:new Map(),socket:null,pingTimer:null,pollGeneration:null,bias:'',playerY:.5,velocity:0,run:'ready',width:0,height:0,score:0,printCount:0,items:[],trades:[],raf:0,retry:0,lastTradeAt:0,lastWsTradeAt:0,seen:new Set(),seenOrder:[],lastFrame:0,feedSource:'WAITING',paused:false,inspectToken:0,fx:[]};
const money=n=>n>=1000?'$'+n.toLocaleString('en-US',{maximumFractionDigits:2}):'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4});
const compactPrice=n=>n>=1e9?'$'+(n/1e9).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'B':n>=1e6?'$'+(n/1e6).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'M':n>=1e4?'$'+(n/1e3).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+'K':money(n);
const liqMoney=n=>n>=100?'$'+n.toLocaleString('en-US',{maximumFractionDigits:0}):money(n);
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
const COLORS={LIQUIDATION:'#ff3d6e',RISK:'#ffd23f',PROFIT:'#2bffb0',LOSS:'#ff8a3d',OPEN:'#4da3ff',CLOSE:'#c77dff'};
function pelletPriority(a,b){return(a.points||0)-(b.points||0)||(a.notional||0)-(b.notional||0)}
function spawn(item){if(!state.bias||state.run==='over'||!Number.isFinite(item.price)||item.price<=0)return;placePellets();const direction=Math.random()<.5?1:-1;if(state.items.length>=state.laneCount){const low=[...state.items,item].sort(pelletPriority)[0];if(low===item)return;state.items=state.items.filter(i=>i!==low)}const available=Array.from({length:state.laneCount},(_,i)=>i).filter(i=>!state.items.some(p=>p.lane===i)),lane=available[Math.floor(Math.random()*available.length)];const height=state.laneCount===1?.5:.12+.76*lane/(state.laneCount-1);state.items.push({...item,direction,lane,height,x:direction===1?-25:state.width+25,y:48+height*Math.max(1,state.height-70)})}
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
 const levels=[['Daily High','dh'],['Daily Open','dO'],['Daily Low','dl'],['Previous Day High','ph'],['Previous Day Low','pl'],['Weekly High','wkh'],['Weekly Low','wkl'],['Monday High','mh'],['Weekly Open','wo'],['Weekend High','wh'],['Weekend Open','wO'],['Weekend Low','wl']];
 const matches=levels.map(([name,key])=>({name,value:state.levels[key]})).filter(level=>Number.isFinite(level.value)&&level.value>0&&Math.abs(price-level.value)/level.value<=0.005);
 matches.sort((a,b)=>Math.abs(price-a.value)/a.value-Math.abs(price-b.value)/b.value);
 return matches[0];
}
const LEVEL_NAMES={dh:['Daily','High'],dO:['Daily','Open'],dl:['Daily','Low'],ph:['Previous Day','High'],pl:['Previous Day','Low'],mh:['Monday','High'],wo:['Weekly','Open'],wkh:['Weekly','High'],wkl:['Weekly','Low'],wh:['Weekend','High'],wO:['Weekend','Open'],wl:['Weekend','Low']};
// A liquidation landing on one or more levels (e.g. Daily/Weekly Low) is annotated with a Key Level line.
function keyLevelNote(price){
 const levels=Object.entries(LEVEL_NAMES).map(([key,[scope,kind]])=>({scope,kind,value:state.levels[key]})).filter(level=>Number.isFinite(level.value)&&level.value>0);
 return matchKeyLevels(price,levels)?.text
}
function addLiquidation(e){
 if(e.kind!=='RISK'&&e.kind!=='EXCHANGE_LIQUIDATION'&&e.notional<50000)return;
 const level=nearbyLevel(e.price);
 if(e.kind==='RISK'&&!level)return;
 const feed=$('#liquidation-feed');if(feed.querySelector('.empty'))feed.innerHTML='';
 const row=document.createElement('div');row.className='liquidation-row '+e.side.toLowerCase()+(e.kind==='RISK'?' imminent':'')+(e.exchange?' exchange':'');
 if(e.exchange){
  const amount=Number.isFinite(e.notional)?compactPrice(e.notional):`${qty(e.quantity)} contracts`;
  const text=document.createElement('span');text.textContent=`${e.side==='LONG'?'🔴':'🟢'} ${e.exchange} #${e.coin} Liquidated ${e.side==='LONG'?'Long':'Short'}: ${amount} at ${liqMoney(e.price)}`;
  const note=keyLevelNote(e.price),noteEl=document.createElement('span');noteEl.className='key-level';noteEl.textContent=note?'📌 '+note:'';
  const time=document.createElement('time');time.dateTime=new Date(e.time).toISOString();time.textContent=new Date(e.time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
  row.append(text,...(note?[noteEl]:[]),time);feed.prepend(row);while(feed.children.length>100)feed.lastChild.remove();return
 }
 const divisor=e.kind==='RISK'&&e.notional>=1000000?1000000:1000;
 const amount='$'+(e.notional/divisor).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})+(divisor===1000000?'M':'K');
 const executionPrice=liqMoney(e.price);
 const context=e.kind==='RISK'&&level?` (near current ${level.name} @ ${money(level.value)})`:'';
 const note=e.kind==='RISK'?'':keyLevelNote(e.price);
 const detail=e.kind==='RISK'?`Imminent ${e.side==='LONG'?'Long':'Short'} Liquidation: ${amount} at ${executionPrice}`:`Liquidated ${e.side==='LONG'?'Long':'Short'}: ${amount} at ${executionPrice}`;
 const text=document.createElement('span');text.textContent=`${e.kind==='RISK'?'⚠️ ':''}${e.side==='LONG'?'🔴':'🟢'} #${e.coin} ${detail}${context}`;
 const noteEl=document.createElement('span');noteEl.className='key-level';noteEl.textContent=note?'📌 '+note:'';
 if(e.kind==='RISK'){
  text.title=`Estimated liquidation price · ${e.distance.toFixed(2)}% from live reference · snapshot ${Math.floor((e.time-e.snapshotTime)/1000)}s old`;
  const referral=document.createElement('a');referral.href='https://app.hyperliquid.xyz/join/CR2140';referral.target='_blank';referral.rel='noopener noreferrer';referral.textContent='[HyperLiquid]';referral.setAttribute('aria-label','Open Hyperliquid using the referral link');
  row.append(text,referral);feed.prepend(row);while(feed.children.length>100)feed.lastChild.remove();return
 }
 const dash=document.createElement('a');dash.href='https://hyperdash.info/trader/'+e.user;dash.target='_blank';dash.rel='noopener noreferrer';dash.textContent='[dash]';dash.setAttribute('aria-label','Open liquidated wallet on Hyperdash');
 const chart=document.createElement('a');chart.href='https://app.hyperliquid.xyz/trade/'+encodeURIComponent(e.coin);chart.target='_blank';chart.rel='noopener noreferrer';chart.textContent='[chart]';chart.setAttribute('aria-label','Open market chart on Hyperliquid');
 const time=document.createElement('time');time.dateTime=new Date(e.time).toISOString();time.textContent=new Date(e.time).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'});
 row.append(text,...(note?[noteEl]:[]),dash,chart,time);feed.prepend(row);while(feed.children.length>100)feed.lastChild.remove()
}
const classifier=createEventClassifier({
 fetchFills:(user,time)=>post({type:'userFillsByTime',user,startTime:Math.max(0,time-5000)}),
 onStatus:text=>{$('#event-status').textContent=text;$('#liquidation-status').textContent=text},
 onEvent:event=>{if(event.kind==='LIQUIDATION')addLiquidation(event);const row=addFeed(event);if(event.kind==='OPEN'&&event.user)addCurrentLeverage(row,event);spawn({user:event.user,event:true,kind:event.kind,label:event.label,notional:event.notional,points:event.points,price:event.price})}
});
const exchangeLiquidationFeeds=createExchangeLiquidationFeeds({
 onStatus:text=>{$('#exchange-liquidation-status').textContent=text},
 onEvent:event=>{addLiquidation({...event,kind:'EXCHANGE_LIQUIDATION'});spawn({kind:'LIQUIDATION',label:`${event.exchange} ${event.side}`,notional:event.notional,quantity:event.quantity,price:event.price,points:10})}
});
function price(p){if(Number.isFinite(p)&&p>0){state.price=p;state.priceAt=Date.now();$('#market-price').textContent=money(p);draw()}}
function setStatus(text,live=false){$('#connection').textContent=text;$('#status-dot').classList.toggle('live',live)}
function setLevelValues(){for(const[id,key]of[['daily-high','dh'],['daily-open','dO'],['daily-low','dl'],['previous-high','ph'],['previous-low','pl'],['weekly-high','wkh'],['weekly-low','wkl'],['monday-high','mh'],['weekly-open','wo'],['weekend-high','wh'],['weekend-open','wO'],['weekend-low','wl']])$('#'+id).textContent=state.levels[key]?money(state.levels[key]):'—'}
function weekendStart(today){const day=new Date(today).getUTCDay();return today-((day+1)%7)*DAY}
function weekStart(today){return today-((new Date(today).getUTCDay()+6)%7)*DAY}
function buildLevels(candles){
 const today=Math.floor(Date.now()/DAY)*DAY,saturday=weekendStart(today);
 const valid=candles.filter(c=>Number.isFinite(c.t)&&c.t%DAY===0&&c.t<=today&&[c.o,c.h,c.l].every(v=>Number.isFinite(v)&&v>0)&&c.h>=c.l).sort((a,b)=>a.t-b.t);
 const adjusted=valid.map(c=>{const live=state.liveExtremes.get(c.t);return live?{...c,h:Math.max(c.h,live.high),l:Math.min(c.l,live.low)}:c});
 const daily=adjusted.find(c=>c.t===today),previous=adjusted.find(c=>c.t===today-DAY),monday=adjusted.find(c=>c.t===weekStart(today)),weekend=adjusted.filter(c=>c.t>=saturday&&c.t<saturday+2*DAY);
 const completeWeekend=weekend.some(c=>c.t===saturday)&&(today===saturday||weekend.some(c=>c.t===saturday+DAY));
 state.levelDay=today;
 const week=adjusted.filter(c=>c.t>=weekStart(today));
 state.levels={dh:daily?.h,dO:daily?.o,dl:daily?.l,ph:previous?.h,pl:previous?.l,wkh:week.length?Math.max(...week.map(c=>c.h)):undefined,wkl:week.length?Math.min(...week.map(c=>c.l)):undefined,mh:monday?.h,wo:monday?.o,wh:completeWeekend?Math.max(...weekend.map(c=>c.h)):undefined,wO:weekend.find(c=>c.t===saturday)?.o,wl:completeWeekend?Math.min(...weekend.map(c=>c.l)):undefined};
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
 if(Number.isFinite(state.levels.wkh))state.levels.wkh=Math.max(state.levels.wkh,px);
 if(Number.isFinite(state.levels.wkl))state.levels.wkl=Math.min(state.levels.wkl,px);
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
 state.levelDay=today;state.levels.dh=state.levels.dO=state.levels.dl=state.levels.ph=state.levels.pl=undefined;
 if(today===weekStart(today))state.levels.mh=state.levels.wo=state.levels.wkh=state.levels.wkl=undefined;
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
function resize(){const r=canvas.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(r.width*dpr);canvas.height=Math.round(r.height*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);state.width=r.width;state.height=r.height;placePellets();draw()}
function getRange(){const vals=[state.price,...Object.values(state.levels).filter(Number.isFinite)].filter(n=>n>0);if(!vals.length)return[0,100];let low=Math.min(...vals),high=Math.max(...vals);if(high===low){low*=.99;high*=1.01}const pad=(high-low)*.15;return[low-pad,high+pad]}
function placePellets(){const height=Math.max(1,state.height-70),count=Math.min(5,Math.floor(.76*height/48)+1);if(count!==state.laneCount){while(state.items.length>count){const low=[...state.items].sort(pelletPriority)[0];state.items=state.items.filter(i=>i!==low)}const ordered=[...state.items].sort((a,b)=>a.height-b.height);ordered.forEach((item,index)=>{item.lane=ordered.length===1?Math.floor((count-1)/2):Math.round(index*(count-1)/(ordered.length-1));item.height=count===1?.5:.12+.76*item.lane/(count-1)});state.laneCount=count}for(const item of state.items)item.y=48+item.height*height}
function drawCharacter(x,y){
 const bull=state.bias==='bull',over=state.run==='over',up=state.run==='playing'&&state.velocity<0;
 const fur=bull?['#c8ff8f','#4cc46c','#1f8050']:['#ffc2b8','#ff6677','#b83a55'],dark=bull?'#14472f':'#6b2036',belly=bull?'#d9ffd0':'#ffe0d8';
 const blink=state.run!=='over'&&Math.floor(Date.now()/2600)%2===0&&Date.now()%2600<140;
 ctx.save();ctx.translate(x,y);ctx.scale(.95,.95);ctx.lineJoin='round';ctx.lineCap='round';
 if(bull){ctx.rotate(over?.25:up?-.12:.06)}else{ctx.rotate(over?-.25:up?-.12:.06)}
 ctx.shadowColor=bull?'#4edb7788':'#ff617188';ctx.shadowBlur=14;
 ctx.fillStyle=bull?'#ffe9a8':'#ffb86b';ctx.strokeStyle=dark;ctx.lineWidth=2;
 for(const s of [-1,1]){ctx.save();ctx.scale(s,1);ctx.translate(20,-4);ctx.rotate(up?-.9:.5);ctx.fillStyle='#fff';ctx.globalAlpha=.92;ctx.beginPath();ctx.ellipse(8,0,13,6,0,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.restore()}
 ctx.shadowBlur=0;
 const body=ctx.createLinearGradient(-14,-24,14,24);body.addColorStop(0,fur[0]);body.addColorStop(.55,fur[1]);body.addColorStop(1,fur[2]);
 if(bull){
  ctx.fillStyle='#fff6d6';
  for(const s of [-1,1]){ctx.beginPath();ctx.moveTo(s*13,-18);ctx.bezierCurveTo(s*24,-18,s*32,-24,s*30,-38);ctx.bezierCurveTo(s*24,-31,s*16,-29,s*8,-26);ctx.closePath();ctx.fill();ctx.stroke()}
  ctx.fillStyle=fur[2];for(const s of [-1,1]){ctx.beginPath();ctx.ellipse(s*25,-8,8,5,s*.5,0,Math.PI*2);ctx.fill();ctx.stroke()}
 }else{
  for(const s of [-1,1]){ctx.fillStyle=fur[1];ctx.beginPath();ctx.arc(s*18,-19,10,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.fillStyle=belly;ctx.beginPath();ctx.arc(s*18,-19,5,0,Math.PI*2);ctx.fill()}
 }
 ctx.fillStyle=body;ctx.beginPath();ctx.arc(0,0,26,0,Math.PI*2);ctx.fill();ctx.stroke();
 ctx.fillStyle='#ffffff55';ctx.beginPath();ctx.ellipse(-12,-15,7,4,-.6,0,Math.PI*2);ctx.fill();
 ctx.fillStyle=belly;ctx.beginPath();ctx.ellipse(0,10,14,10,0,0,Math.PI*2);ctx.fill();
 ctx.fillStyle='#ff7aa855';for(const s of [-1,1]){ctx.beginPath();ctx.ellipse(s*19,6,5,3.5,0,0,Math.PI*2);ctx.fill()}
 for(const s of [-1,1]){const ex=s*11,ey=-6;
  if(over){ctx.strokeStyle=dark;ctx.lineWidth=2.5;ctx.beginPath();ctx.moveTo(ex-4,ey-4);ctx.lineTo(ex+4,ey+4);ctx.moveTo(ex+4,ey-4);ctx.lineTo(ex-4,ey+4);ctx.stroke()}
  else if(blink){ctx.strokeStyle=dark;ctx.lineWidth=2.5;ctx.beginPath();ctx.moveTo(ex-4,ey);ctx.quadraticCurveTo(ex,ey+4,ex+4,ey);ctx.stroke()}
  else{ctx.fillStyle='#fff';ctx.strokeStyle=dark;ctx.lineWidth=1.5;ctx.beginPath();ctx.ellipse(ex,ey,6,7,0,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.fillStyle='#14211c';ctx.beginPath();ctx.arc(ex+s*0.5,ey+1,4,0,Math.PI*2);ctx.fill();ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(ex+s*0.5-1.4,ey-1,1.6,0,Math.PI*2);ctx.fill()}
 }
 ctx.strokeStyle=dark;ctx.lineWidth=2.5;ctx.beginPath();
 if(bull){ctx.moveTo(-17,over?-16:-18);ctx.lineTo(-6,-14);ctx.moveTo(17,over?-16:-18);ctx.lineTo(6,-14)}else{ctx.moveTo(-17,over?-12:-16);ctx.quadraticCurveTo(-11,-19,-5,-15);ctx.moveTo(17,over?-12:-16);ctx.quadraticCurveTo(11,-19,5,-15)}
 ctx.stroke();
 if(bull){ctx.strokeStyle='#ffd36d';ctx.lineWidth=2.2;ctx.beginPath();ctx.arc(0,14,4,0,Math.PI);ctx.stroke();ctx.fillStyle=dark;ctx.beginPath();ctx.arc(-4,9,1.8,0,Math.PI*2);ctx.arc(4,9,1.8,0,Math.PI*2);ctx.fill()}
 else{ctx.fillStyle=dark;ctx.beginPath();ctx.ellipse(0,8,4,3,0,0,Math.PI*2);ctx.fill()}
 ctx.strokeStyle=dark;ctx.lineWidth=2;ctx.beginPath();
 if(over){ctx.moveTo(-5,19);ctx.quadraticCurveTo(0,14,5,19)}else if(up){ctx.ellipse(0,15,5,4,0,0,Math.PI);ctx.fillStyle='#ff5d70';ctx.fill()}else{ctx.moveTo(-6,14);ctx.quadraticCurveTo(0,20,6,14)}
 ctx.stroke();
 if(over){ctx.fillStyle='#67d8ff';for(const s of [-1,1]){ctx.beginPath();ctx.moveTo(s*19,-2);ctx.quadraticCurveTo(s*13,6,s*19,9);ctx.quadraticCurveTo(s*25,6,s*19,-2);ctx.fill()}}
 ctx.restore();
}
function drawSpikes(w,h){const size=Math.max(14,Math.min(22,w/24)),top=h-size-4,count=Math.ceil(w/size);ctx.save();ctx.fillStyle='#ff4d5a';ctx.shadowColor='#ff4d5a';ctx.shadowBlur=10;ctx.beginPath();for(let i=0;i<count;i++){ctx.moveTo(i*size,h);ctx.lineTo(i*size+size/2,top);ctx.lineTo((i+1)*size,h)}ctx.fill();ctx.restore();ctx.fillStyle='#ff4d5a';ctx.fillRect(0,h-4,w,4)}
function draw(){const w=state.width,h=state.height;if(!w||!h)return;ctx.clearRect(0,0,w,h);ctx.fillStyle='#091310';ctx.fillRect(0,0,w,h);const compact=w<500,labelWidth=compact?62:82,pad={l:18,r:labelWidth,t:48,b:22},cw=Math.max(40,w-pad.l-pad.r),ch=h-pad.t-pad.b,[lo,hi]=getRange(),y=p=>pad.t+(hi-p)/(hi-lo)*ch;ctx.strokeStyle='#a6f36b0d';for(let i=0;i<6;i++){const yy=pad.t+i*ch/5;ctx.beginPath();ctx.moveTo(0,yy);ctx.lineTo(w,yy);ctx.stroke()}
 const raw=[['dh','Daily High','#4ade80'],['dO','Daily Open','#f4c96b'],['dl','Daily Low','#ff6b75'],['ph','Prev Day High','#4ade80'],['pl','Prev Day Low','#ff6b75'],['wkh','Weekly High','#4ade80'],['wkl','Weekly Low','#ff6b75'],['mh','Monday High','#4ade80'],['wo','Weekly Open','#f4c96b'],['wh','Weekend High','#4ade80'],['wO','Weekend Open','#f4c96b'],['wl','Weekend Low','#ff6b75']].filter(([key])=>Number.isFinite(state.levels[key])&&state.levels[key]>=lo&&state.levels[key]<=hi).map(([key,label,color])=>({key,label,price:money(state.levels[key]),color,y:y(state.levels[key])})).sort((a,b)=>a.y-b.y);
 const groups=[];for(const level of raw){let group=groups.at(-1);if(!group||Math.abs(level.y-group.center)>11){group={center:level.y,levels:[]};groups.push(group)}group.levels.push(level);group.center=group.levels.reduce((sum,item)=>sum+item.y,0)/group.levels.length}
 for(const group of groups){group.levels.forEach((level,index)=>{ctx.strokeStyle=level.color+'aa';ctx.lineWidth=1.5;ctx.setLineDash(level.key[0]==='w'?[5,4]:[]);ctx.beginPath();ctx.moveTo(0,group.center);ctx.lineTo(w,group.center);ctx.stroke();ctx.setLineDash([]);const font=compact?7:8,row=Math.floor(index/2),step=font+4,nameY=group.center-4-(row?(2*row-1)*step+step:0),priceY=row?nameY+step:group.center+font+4;ctx.font=`500 ${font}px "DM Mono", monospace`;const edgePad=4,nameW=ctx.measureText(level.label).width,priceW=ctx.measureText(level.price).width,textW=Math.max(nameW,priceW),solo=group.levels.length===1,left=index%2===0,x0=solo?(w-textW)/2:left?pad.l+edgePad:w-pad.r-textW-edgePad;for(const[text,ty,tw]of[[level.label,nameY,nameW],[level.price,priceY,priceW]]){const x=solo?(w-tw)/2:left?x0:x0+textW-tw;ctx.fillStyle='#07100fdd';ctx.fillRect(x-3,ty-font+1,tw+6,font+3);ctx.fillStyle=level.color;ctx.fillText(text,x,ty)}})}
 if(state.price){const yy=y(state.price);ctx.setLineDash([3,5]);ctx.strokeStyle='#eff6ee88';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(0,yy);ctx.lineTo(w,yy);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#eef5ef';ctx.font='10px "DM Mono", monospace';ctx.fillText(money(state.price),pad.l+3,Math.max(pad.t+12,yy-6))}
 drawSpikes(w,h);const px=w/2,py=pad.t+state.playerY*ch;drawCharacter(px,py);for(const item of state.items){ctx.save();const base=5+Math.min(5,Math.log10((item.notional||0)+1)),pr=base+2+Math.sin(Date.now()/180+item.x/40)*1.2;ctx.fillStyle=COLORS[item.kind]||'#f4c96b';ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=18;ctx.beginPath();ctx.arc(item.x,item.y,pr,0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;ctx.strokeStyle='#ffffffcc';ctx.lineWidth=1.8;ctx.stroke();ctx.fillStyle='#ffffffdd';ctx.beginPath();ctx.arc(item.x-pr*.32,item.y-pr*.34,pr*.28,0,Math.PI*2);ctx.fill();ctx.fillStyle=COLORS[item.kind]||'#f4c96b';ctx.font=`${compact?7:8}px "DM Mono", monospace`;const radius=pr,gap=radius+16;ctx.textAlign=item.direction===1?'left':'right';ctx.fillText(`${item.label||'RISK'} ${Number.isFinite(item.notional)?money(item.notional):qty(item.quantity)+' contracts'}`,item.x+item.direction*gap,item.y+3);ctx.restore()}drawFx();if(!state.items.length){ctx.fillStyle='#718078';ctx.font='10px "DM Mono", monospace';ctx.fillText(state.bias?'Waiting for a liquidation, risk alert, or position event…':'Choose Bull or Bear to play',pad.l+10,h-pad.b-26)}}
function toggleFull(){const card=document.querySelector('.game-card'),on=!card.classList.contains('full');card.classList.toggle('full',on);$('#full-btn').setAttribute('aria-pressed',String(on));if(on&&card.requestFullscreen)card.requestFullscreen().catch(()=>{});else if(!on&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});setTimeout(resize,50)}
function roundLabel(){$('#round-label').textContent=state.paused?'PAUSED · POSITION CHECK':!state.bias?'SELECT A SIDE':state.run==='over'?'GAME OVER · TAP TO RESTART':`${state.bias.toUpperCase()} · ${state.run==='ready'?'TAP TO START':'DODGE EVENTS'}`}
function resetRun(){state.run='ready';state.playerY=.5;state.velocity=0;state.score=0;state.items=[];state.lastFrame=0;$('#score').textContent='0000';roundLabel()}
function burst(x,y){if(typeof matchMedia==='function'&&matchMedia('(prefers-reduced-motion: reduce)').matches)return;const now=Date.now(),base=Math.random()*360;for(let i=0;i<14;i++){const a=Math.PI*2*i/14+Math.random()*.3,v=70+Math.random()*90;state.fx.push({kind:'spark',x,y,vx:Math.cos(a)*v,vy:Math.sin(a)*v,hue:base+i*360/14,born:now,life:500+Math.random()*250})}state.fx=state.fx.slice(-80)}
function pulseScore(){const el=$('#score');if(!el.classList?.remove)return;el.classList.remove('pulse');void el.offsetWidth;el.classList.add('pulse')}
function drawFx(){const now=Date.now();state.fx=state.fx.filter(f=>now-f.born<f.life);for(const f of state.fx){const t=(now-f.born)/f.life;ctx.save();ctx.globalAlpha=1-t;{const d=t*(1-t*.4),x=f.x+f.vx*d,y=f.y+f.vy*d,r=4*(1-t)+1.5,g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,`hsl(${f.hue},100%,85%)`);g.addColorStop(1,`hsl(${f.hue+60},95%,55%)`);ctx.fillStyle=g;ctx.shadowColor=`hsl(${f.hue},95%,60%)`;ctx.shadowBlur=10;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()}ctx.restore()}}
function flap(point){if(state.paused||!state.bias)return;if(state.run==='over')resetRun();state.run='playing';state.velocity=FLAP_VELOCITY;if(point&&Number.isFinite(point.x))burst(point.x,point.y);pulseScore();roundLabel();draw()}
function animate(now){const dt=state.lastFrame?Math.min(Math.max(0,(now-state.lastFrame)/1000),.05):0;state.lastFrame=now;if(state.paused||state.run!=='playing'||state.height<=70){state.raf=requestAnimationFrame(animate);return}placePellets();const height=state.height-70,playerX=state.width/2;state.velocity+=GRAVITY*dt;state.playerY+=state.velocity*dt/height;if(state.playerY<0){state.playerY=0;state.velocity=Math.max(0,state.velocity)}if(state.playerY>=1){state.playerY=1;state.run='over'}const playerY=48+state.playerY*height;for(const item of state.items){item.x+=item.direction*110*dt;if(Math.abs(item.x-playerX)<=25&&Math.abs(item.y-playerY)<34){state.run='over';break}if((item.x-playerX)*item.direction>25&&!item.passed){item.passed=true;state.score++;$('#score').textContent=String(state.score).padStart(4,'0');pulseScore()}}state.items=state.items.filter(i=>i.x>-150&&i.x<state.width+150);if(state.run==='over')roundLabel();draw();state.raf=requestAnimationFrame(animate)}
function chooseBias(b){state.bias=b;resetRun();document.querySelectorAll('.bias').forEach(button=>{const selected=button.dataset.bias===b;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected))});$('#arena-message').textContent='Dodge both sides. Heights are random, not market prices.';draw()}
document.querySelectorAll('.asset').forEach(button=>button.addEventListener('click',()=>{
 if(button.dataset.asset===state.asset)return;
 document.querySelectorAll('.asset').forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button))});
 state.asset=button.dataset.asset;state.generation++;state.liveSince=Date.now()-5000;
 riskScanner.reset(state.asset);classifier.reset();exchangeLiquidationFeeds.setAsset(state.asset);setPaused(false);
 resetRun();state.trades=[];state.seen.clear();state.seenOrder=[];
 state.price=0;state.priceAt=0;state.lastMidAt=0;state.levels={};state.levelDay=Math.floor(Date.now()/DAY)*DAY;state.liveExtremes.clear();state.lastTradeAt=0;state.lastWsTradeAt=0;state.feedSource='WAITING';state.score=0;state.printCount=0;
 $('#market-price').textContent='—';$('#open-interest').textContent='—';$('#updated').textContent='Loading candles';
 $('#liquidation-feed').innerHTML='<span class="empty">Waiting for confirmed liquidations in the selected market.</span>';
 $('#score').textContent='0000';$('#prints').textContent='0';$('#flow-updated').textContent='Waiting for trades';
 setLevelValues();renderFeed();renderFlow();connect();pollRecentTrades();loadCandles();loadContext();
}));document.querySelectorAll('.bias').forEach(button=>button.addEventListener('click',()=>chooseBias(button.dataset.bias)));document.addEventListener('keydown',e=>{if(e.key==='Escape'&&state.paused){setPaused(false);return}if(state.paused)return;if([' ','ArrowUp','w','W'].includes(e.key)&&!e.repeat){if(e.target?.matches?.('a, input, select, textarea, [contenteditable="true"]'))return;if(e.key===' '&&e.target?.matches?.('button')&&e.target.dataset.bias!==state.bias)return;e.preventDefault();flap()}});$('#flap-btn').addEventListener('click',()=>flap());function setPaused(on){state.paused=on;if(!on){$('#position-card').hidden=true;state.inspectToken++;state.lastFrame=0}roundLabel()}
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
let lastTap=0,lastTappedItem=null;canvas.addEventListener('pointerdown',e=>{if(state.paused)return;const t=performance.now(),p=pelletAt(e);if(p&&state.run==='over'){lastTap=0;lastTappedItem=null;inspect(p);return}if(p&&p===lastTappedItem&&t-lastTap<500){lastTap=0;lastTappedItem=null;inspect(p);return}lastTap=t;lastTappedItem=p;const r=canvas.getBoundingClientRect();flap({x:e.clientX-r.left,y:e.clientY-r.top})});canvas.addEventListener('pointermove',e=>{canvas.style.cursor=pelletAt(e)?'pointer':''});
riskScanner.reset(state.asset);exchangeLiquidationFeeds.start(state.asset);new ResizeObserver(resize).observe(canvas);$('#full-btn').addEventListener('click',toggleFull);document.addEventListener('fullscreenchange',()=>{const card=document.querySelector('.game-card');if(!document.fullscreenElement&&card.classList.contains('full')){card.classList.remove('full');$('#full-btn').setAttribute('aria-pressed','false')}});resize();connect();pollRecentTrades();loadCandles();loadContext();setInterval(pollRecentTrades,3000);setInterval(loadCandles,300000);setInterval(loadContext,15000);setInterval(()=>{rollLevelDay();renderFlow()},1000);setInterval(()=>{riskScanner.tick();classifier.tick()},1000);classifier.reset();animate();
