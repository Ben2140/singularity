'use strict';
const INFO='https://api.hyperliquid.xyz/info',WS='wss://api.hyperliquid.xyz/ws';
const $=s=>document.querySelector(s),canvas=$('#arena'),ctx=canvas.getContext('2d');
const state={asset:'BTC',generation:0,liveSince:Date.now()-5000,price:0,lastMidAt:0,levels:{},socket:null,pingTimer:null,pollGeneration:null,bias:'',playerY:.5,width:0,height:0,score:0,printCount:0,items:[],trades:[],mouthUntil:0,raf:0,retry:0,lastTradeAt:0,lastWsTradeAt:0,seen:new Set(),seenOrder:[],lastFrame:0,feedSource:'WAITING',paused:false,inspectToken:0};
const money=n=>n>=1000?'$'+n.toLocaleString('en-US',{maximumFractionDigits:0}):'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:4});
const qty=n=>Number(n||0).toLocaleString('en-US',{maximumFractionDigits:4});
async function post(payload){const r=await fetch(INFO,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(`HTTP ${r.status}`);return r.json()}
const riskScanner=createRiskScanner({
 fetchState:user=>post({type:'clearinghouseState',user}),
 onStatus:text=>{$('#risk-status').textContent=text},
 onAlert:alert=>{
  addFeed({kind:'RISK',label:`IMMINENT ${alert.side}`,notional:alert.notional,price:alert.liquidationPrice,user:alert.user});
  spawn({user:alert.user,risk:true,kind:'RISK',label:`IMMINENT ${alert.side}`,notional:alert.notional,points:5});
 }
});
const COLORS={LIQUIDATION:'#ff5a67',RISK:'#f4c96b',PROFIT:'#63e6be',LOSS:'#ff9f6b',OPEN:'#8fb8ff',CLOSE:'#c4cdc8'};
function spawn(item){if(!state.bias)return;state.items.push({x:state.width+25,y:55+Math.random()*Math.max(80,state.height-110),...item});state.items=state.items.slice(-100)}
function addFeed(e){const feed=$('#event-feed');if(feed.querySelector('.empty'))feed.innerHTML='';const row=document.createElement(e.user?'a':'div');row.className='ev '+e.kind.toLowerCase();if(e.user){row.href='https://hyperdash.info/trader/'+e.user;row.target='_blank';row.rel='noopener noreferrer';row.title='Open this wallet\'s positions'}for(const[cls,text]of[['tag',e.label],['size',money(e.notional)],['px',e.price?'@ '+money(e.price):''],['wallet',e.user?e.user.slice(0,6)+'…'+e.user.slice(-4)+' ↗':''],['when',new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit',second:'2-digit'})]]){const c=document.createElement('span');c.className=cls;c.textContent=text;row.append(c)}feed.prepend(row);while(feed.children.length>20)feed.lastChild.remove()}
const classifier=createEventClassifier({
 fetchFills:user=>post({type:'userFills',user}),
 onStatus:text=>{$('#event-status').textContent=text},
 onEvent:event=>{addFeed(event);spawn({user:event.user,event:true,kind:event.kind,label:event.label,notional:event.notional,points:event.points})}
});
function price(p){if(Number.isFinite(p)&&p>0){state.price=p;$('#market-price').textContent=money(p);draw()}}
function setStatus(text,live=false){$('#connection').textContent=text;$('#status-dot').classList.toggle('live',live)}
function setLevelValues(){for(const[id,key]of[['daily-high','dh'],['daily-open','dO'],['daily-low','dl'],['weekend-high','wh'],['weekend-open','wO'],['weekend-low','wl']])$('#'+id).textContent=state.levels[key]?money(state.levels[key]):'—'}
function buildLevels(candles){const now=Date.now(),today=Math.floor(now/86400000)*86400000,daily=candles.find(c=>c.t===today)||candles.at(-1),weekendCandles=candles.filter(c=>[0,6].includes(new Date(c.t).getUTCDay()));let wk=null;if(weekendCandles.length){const latest=weekendCandles.at(-1),saturday=latest.t-(new Date(latest.t).getUTCDay()===0?86400000:0),group=weekendCandles.filter(c=>c.t>=saturday&&c.t<saturday+172800000);if(group.length)wk={high:Math.max(...group.map(c=>c.h)),low:Math.min(...group.map(c=>c.l)),open:group.find(c=>new Date(c.t).getUTCDay()===6)?.o||group[0].o}}state.levels={dh:daily?.h,dO:daily?.o,dl:daily?.l,wh:wk?.high,wO:wk?.open,wl:wk?.low};setLevelValues();draw()}
async function loadCandles(){
 const generation=state.generation,asset=state.asset;
 try{const end=Date.now(),data=await post({type:'candleSnapshot',req:{coin:asset,interval:'1d',startTime:end-35*86400000,endTime:end}});
  if(generation!==state.generation)return;
  if(!Array.isArray(data)||!data.length)throw Error('No candles');
  buildLevels(data.map(c=>({t:+c.t,o:+c.o,h:+c.h,l:+c.l,c:+c.c})));
  $('#updated').textContent='UPDATED '+new Date().toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'});
  $('#data-note').textContent='Daily and weekend levels use Hyperliquid daily candles in UTC. Weekend values are aggregated from the most recent Saturday and Sunday.';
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
  riskScanner.addUsers(t.users);
  const id=tradeId(t);if(state.seen.has(id))continue;
  state.seen.add(id);state.seenOrder.push(id);if(state.seenOrder.length>10000)state.seen.delete(state.seenOrder.shift());
  const side=t.side==='B'?'B':'S',trade={side,price:px,size:sz,notional:px*sz,time};
  state.trades.push(trade);
  classifier.add({tid:t.tid,hash:t.hash,coin:t.coin,side:t.side,price:px,notional:trade.notional,time,users:t.users});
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
function drawCharacter(x,y,now){const bull=state.bias==='bull',open=now<state.mouthUntil||Math.sin(now/95)>0.88;ctx.save();ctx.translate(x,y);ctx.lineJoin='round';ctx.lineCap='round';ctx.fillStyle=bull?'#91b94b':'#b8a27e';ctx.strokeStyle=bull?'#d4e49a':'#e0cba6';ctx.lineWidth=2;
 if(bull){ctx.beginPath();ctx.ellipse(-5,5,23,11,-.06,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(-20,4);ctx.quadraticCurveTo(-31,-7,-34,-2);ctx.quadraticCurveTo(-28,3,-23,10);ctx.stroke();ctx.beginPath();ctx.ellipse(6,-6,14,13,0,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(11,-15);ctx.quadraticCurveTo(13,-27,22,-29);ctx.quadraticCurveTo(21,-19,17,-12);ctx.moveTo(-1,-17);ctx.quadraticCurveTo(-9,-27,-17,-25);ctx.quadraticCurveTo(-12,-16,-7,-11);ctx.stroke();ctx.beginPath();ctx.moveTo(13,-10);ctx.quadraticCurveTo(24,-9,30,-3);ctx.quadraticCurveTo(31,1,25,4);ctx.lineTo(16,3);ctx.lineTo(12,-2);ctx.closePath();ctx.fill();ctx.stroke();ctx.fillStyle='#111915';ctx.beginPath();ctx.arc(8,-10,2,0,Math.PI*2);ctx.fill();ctx.fillStyle='#e7e4c9';ctx.beginPath();ctx.moveTo(21,-1);ctx.lineTo(28,1);ctx.lineTo(21,3);ctx.fill();if(open){ctx.fillStyle='#301c19';ctx.beginPath();ctx.moveTo(17,1);ctx.quadraticCurveTo(25,4,30,0);ctx.quadraticCurveTo(26,9,18,6);ctx.closePath();ctx.fill()}}
 else{ctx.beginPath();ctx.ellipse(-4,6,23,12,0,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.beginPath();ctx.moveTo(-22,5);ctx.quadraticCurveTo(-31,-2,-34,3);ctx.quadraticCurveTo(-28,12,-21,12);ctx.stroke();ctx.beginPath();ctx.ellipse(7,-6,15,14,0,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.beginPath();ctx.arc(-2,-18,6,Math.PI,Math.PI*2);ctx.arc(13,-18,6,Math.PI,Math.PI*2);ctx.fill();ctx.stroke();ctx.beginPath();ctx.ellipse(19,1,11,8,0,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.fillStyle='#151613';ctx.beginPath();ctx.arc(12,-10,2,0,Math.PI*2);ctx.fill();ctx.beginPath();ctx.ellipse(27,-1,3,2,0,0,Math.PI*2);ctx.fill();ctx.fillStyle='#e9dfc9';ctx.beginPath();ctx.moveTo(16,4);ctx.lineTo(19,9);ctx.lineTo(21,4);ctx.fill();if(open){ctx.fillStyle='#301c19';ctx.beginPath();ctx.ellipse(24,5,7,5,0,0,Math.PI*2);ctx.fill()}}
 // The Pac-Man wedge animates only at the muzzle; body and head silhouette stay intact.
 if(open){ctx.fillStyle='#091310';ctx.beginPath();ctx.moveTo(29,2);ctx.lineTo(41,-5);ctx.lineTo(41,10);ctx.closePath();ctx.fill()}ctx.restore()}
function draw(){const w=state.width,h=state.height;if(!w||!h)return;ctx.clearRect(0,0,w,h);ctx.fillStyle='#091310';ctx.fillRect(0,0,w,h);const compact=w<500,labelWidth=compact?62:82,pad={l:18,r:labelWidth,t:48,b:22},cw=Math.max(40,w-pad.l-pad.r),ch=h-pad.t-pad.b,[lo,hi]=getRange(),y=p=>pad.t+(hi-p)/(hi-lo)*ch;ctx.strokeStyle='#a6f36b0d';for(let i=0;i<6;i++){const yy=pad.t+i*ch/5;ctx.beginPath();ctx.moveTo(pad.l,yy);ctx.lineTo(w-pad.r,yy);ctx.stroke()}
 const raw=[['dh','Daily High','#63e6be'],['dO','Daily Open','#63e6be'],['dl','Daily Low','#63e6be'],['wh','Weekend High','#f4c96b'],['wO','Weekend Open','#f4c96b'],['wl','Weekend Low','#f4c96b']].filter(([key])=>Number.isFinite(state.levels[key])&&state.levels[key]>=lo&&state.levels[key]<=hi).map(([key,label,color])=>({key,label,color,y:y(state.levels[key])})).sort((a,b)=>a.y-b.y);
 const groups=[];for(const level of raw){let group=groups.at(-1);if(!group||Math.abs(level.y-group.center)>11){group={center:level.y,levels:[]};groups.push(group)}group.levels.push(level);group.center=group.levels.reduce((sum,item)=>sum+item.y,0)/group.levels.length}
 for(const group of groups){const thick=Math.min(5,1.5+group.levels.length*1.25);ctx.strokeStyle=group.levels.length>1?'#fff':'#ffffff77';ctx.lineWidth=thick;ctx.setLineDash(group.levels.some(l=>l.key[0]==='w')?[5,4]:[]);ctx.beginPath();ctx.moveTo(pad.l,group.center);ctx.lineTo(w-pad.r,group.center);ctx.stroke();ctx.setLineDash([]);group.levels.forEach((level,index)=>{const labelY=group.center+(index%2===0?-8:12),font=compact?7:8;ctx.font=`500 ${font}px "DM Mono", monospace`;const text=level.label,textW=ctx.measureText(text).width,edgePad=4;const slotLeft=pad.l+index*(cw/group.levels.length),slotRight=pad.l+(index+1)*(cw/group.levels.length);let x=Math.max(slotLeft+edgePad,Math.min(slotRight-textW-edgePad,slotLeft+(slotRight-slotLeft-textW)/2));if(textW+edgePad*2>slotRight-slotLeft)x=index%2===0?pad.l+edgePad:w-pad.r-textW-edgePad;ctx.fillStyle='#07100fdd';ctx.fillRect(x-3,labelY-font+1,textW+6,font+3);ctx.fillStyle=level.color;ctx.fillText(text,x,labelY);})}
 if(state.price){const yy=y(state.price);ctx.setLineDash([3,5]);ctx.strokeStyle='#eff6ee88';ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(pad.l,yy);ctx.lineTo(w-pad.r,yy);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#eef5ef';ctx.font='10px "DM Mono", monospace';ctx.fillText(money(state.price),pad.l+3,Math.max(pad.t+12,yy-6))}
 const px=pad.l+Math.min(cw*.16,72),py=pad.t+state.playerY*ch;drawCharacter(px,py,performance.now());for(const item of state.items){ctx.save();ctx.fillStyle=COLORS[item.kind]||'#f4c96b';ctx.shadowColor=ctx.fillStyle;ctx.shadowBlur=8;ctx.beginPath();ctx.arc(item.x,item.y,5+Math.min(5,Math.log10(item.notional+1)),0,Math.PI*2);ctx.fill();ctx.shadowBlur=0;ctx.font=`${compact?7:8}px "DM Mono", monospace`;ctx.fillText(`${item.label||'RISK'} ${money(item.notional)}`,item.x+9,item.y+3);ctx.restore()}if(!state.items.length){ctx.fillStyle='#718078';ctx.font='10px "DM Mono", monospace';ctx.fillText(state.bias?'Waiting for a liquidation, risk alert, or position event…':'Choose Bull or Bear to guide the character',pad.l+10,h-pad.b-12)}}
function animate(now){if(state.paused){state.lastFrame=now;state.raf=requestAnimationFrame(animate);return}const dt=state.lastFrame?Math.min((now-state.lastFrame)/1000,.05):0;state.lastFrame=now;const padL=18,labelWidth=state.width<500?62:82,cw=Math.max(40,state.width-padL-labelWidth),playerX=padL+Math.min(cw*.16,72),playerY=48+state.playerY*Math.max(1,state.height-70);for(const item of state.items){item.x-=110*dt;if(state.bias&&item.x<=playerX+24&&item.x>=playerX-25&&Math.abs(item.y-playerY)<34){state.score+=item.points||(item.risk?5:1);$('#score').textContent=String(state.score).padStart(4,'0');state.mouthUntil=now+300;item.caught=true}else if(item.x<playerX-45){item.missed=true}}state.items=state.items.filter(i=>!i.missed&&!i.caught&&i.x>-150);draw();state.raf=requestAnimationFrame(animate)}
function chooseBias(b){state.bias=b;document.querySelectorAll('.bias').forEach(button=>{const selected=button.dataset.bias===b;button.classList.toggle('selected',selected);button.setAttribute('aria-pressed',String(selected))});$('#round-label').textContent=b==='bull'?'BULL · CATCHING LIVE PRINTS':'BEAR · CATCHING LIVE PRINTS';$('#arena-message').textContent='Amber: sampled risk (+5). Trade prints: +1. Neither proves a liquidation.';draw()}
function move(dir){state.playerY=Math.max(.08,Math.min(.92,state.playerY+dir*.08));draw()}
document.querySelectorAll('.asset').forEach(button=>button.addEventListener('click',()=>{
 if(button.dataset.asset===state.asset)return;
 document.querySelectorAll('.asset').forEach(b=>{b.classList.toggle('active',b===button);b.setAttribute('aria-pressed',String(b===button))});
 state.asset=button.dataset.asset;state.generation++;state.liveSince=Date.now()-5000;
 riskScanner.reset(state.asset);classifier.reset();setPaused(false);
 state.items=[];state.trades=[];state.seen.clear();state.seenOrder=[];
 state.price=0;state.lastMidAt=0;state.levels={};state.lastTradeAt=0;state.lastWsTradeAt=0;state.feedSource='WAITING';state.score=0;state.printCount=0;
 $('#market-price').textContent='—';$('#open-interest').textContent='—';$('#updated').textContent='Loading candles';
 $('#score').textContent='0000';$('#prints').textContent='0';$('#flow-updated').textContent='Waiting for trades';
 setLevelValues();renderFeed();renderFlow();connect();pollRecentTrades();loadCandles();loadContext();
}));document.querySelectorAll('.bias').forEach(button=>button.addEventListener('click',()=>chooseBias(button.dataset.bias)));document.addEventListener('keydown',e=>{if(e.key==='Escape'&&state.paused){setPaused(false);return}if(state.paused)return;if(['ArrowUp','w','W'].includes(e.key)){e.preventDefault();move(-1)}if(['ArrowDown','s','S'].includes(e.key)){e.preventDefault();move(1)}});document.querySelectorAll('[data-move]').forEach(button=>button.addEventListener('pointerdown',e=>{e.preventDefault();move(button.dataset.move==='up'?-1:1)}));function setPaused(on){state.paused=on;$('#round-label').textContent=on?'PAUSED · POSITION CHECK':state.bias==='bull'?'BULL · CATCHING LIVE EVENTS':state.bias==='bear'?'BEAR · CATCHING LIVE EVENTS':'SELECT A SIDE';if(!on){$('#position-card').hidden=true;state.inspectToken++}}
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
function pelletAt(e){const r=canvas.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top;let best=null,bd=22;for(const i of state.items){if(!i.user)continue;const d=Math.hypot(i.x-x,i.y-y);if(d<bd){bd=d;best=i}}return best}
let dragging=false;canvas.addEventListener('click',e=>{const p=pelletAt(e);if(p)inspect(p)});canvas.addEventListener('pointerdown',e=>{if(pelletAt(e))return;dragging=true;canvas.setPointerCapture(e.pointerId);setFromPointer(e)});canvas.addEventListener('pointermove',e=>{canvas.style.cursor=pelletAt(e)?'pointer':'';if(dragging)setFromPointer(e)});canvas.addEventListener('pointerup',()=>dragging=false);canvas.addEventListener('pointercancel',()=>dragging=false);function setFromPointer(e){const r=canvas.getBoundingClientRect();state.playerY=Math.max(.08,Math.min(.92,(e.clientY-r.top-48)/(r.height-70)));draw()}
riskScanner.reset(state.asset);new ResizeObserver(resize).observe(canvas);resize();connect();pollRecentTrades();loadCandles();loadContext();setInterval(pollRecentTrades,3000);setInterval(loadCandles,300000);setInterval(loadContext,15000);setInterval(renderFlow,1000);setInterval(()=>{riskScanner.tick();classifier.tick()},1000);classifier.reset();animate();
