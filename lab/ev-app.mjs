import {MAX_STOPS,MAX_CHARGERS,evError,drive,timeline,stranded} from './ev-engine.mjs?v=2';
import {DEPOT,STOPS,CHARGERS,estimate} from './ev-demo.mjs?v=2';
import {legRequest,readLegs} from './road-legs.mjs';

const $=id=>document.getElementById(id),OSRM='https://router.project-osrm.org',COLORS=['#196357','#b87a16','#5a57b0','#2f6fa8','#8a4f86','#5d7a1f','#3c4a52','#94543a'],COLD=1.35;
const calm=matchMedia('(prefers-reduced-motion: reduce)').matches,copy=x=>structuredClone(x);
let depot=copy(DEPOT),stops=copy(STOPS),chargers=copy(CHARGERS),net=null,plain=null,plan=null,view='plain',legs={},worker=null,run=0,busy='',epoch=0,lastCall=0,legJob=null,T=0,timer=0,map,layer,vanLayer,adding='stop',wait=0,picked=0,lookFailed=false;
const num=(v,d=0)=>v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}),money=v=>'$'+num(v),clock=m=>{const t=Math.round(m);return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');};
const parseClock=v=>{const m=/^(\d\d):(\d\d)/.exec(v);return m?m[1]*60+ +m[2]:NaN;},val=id=>Number($(id).value),nodes=()=>[depot,...stops,...chargers],name=i=>nodes()[i].name;
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
function say(t,bad=false){$('status').textContent=t;$('status').classList.toggle('bad',bad);}
function problem(){
  const battery=val('battery');
  return {stops,chargers,miles:net?.miles,minutes:net?.minutes,vans:Math.floor(val('vans')),battery,perMile:val('perMile')*($('cold').checked?COLD:1),reserve:battery*val('reserve')/100,vanKw:val('vanKw'),capacity:val('capacity'),open:parseClock($('open').value),close:parseClock($('close').value),wage:val('wage'),depotPrice:val('depotPrice'),mpg:val('mpg'),diesel:val('diesel')};
}
// The diesel-style plan never depends on the battery, so it is re-read live as the battery changes.
const shown=()=>view==='plan'?plan:plain,days=()=>{const p=problem(),s=shown();return s&&net?(view==='plan'?s.days:s.days.map(d=>drive(p,d.seq))):[];};

/* ---------- roads ---------- */
function loadLeaflet(){return window.L?Promise.resolve():new Promise((ok,fail)=>{document.head.append(Object.assign(document.createElement('link'),{rel:'stylesheet',href:'routeopt/vendor/leaflet/leaflet.css'}),Object.assign(document.createElement('script'),{src:'routeopt/vendor/leaflet/leaflet.js',onload:ok,onerror:fail}));});}
async function osrm(path,signal){
  const pause=lastCall+1100-Date.now();lastCall=Date.now()+Math.max(0,pause);if(pause>0)await new Promise(ok=>setTimeout(ok,pause));signal?.throwIfAborted();
  const limit=AbortSignal.timeout(12000),r=await fetch(OSRM+path,{signal:signal?AbortSignal.any([signal,limit]):limit});if(!r.ok)throw Error();const j=await r.json();if(j.code!=='Ok')throw Error();return j;
}
async function roads(){
  if(net)return true;const mine=epoch,pts=nodes();
  try{
    const j=await osrm('/table/v1/driving/'+pts.map(p=>p.x+','+p.y).join(';')+'?annotations=distance,duration');if(mine!==epoch)return false;
    const scale=(m,k)=>m.map((r,a)=>r.map((v,b)=>{if(a===b)return 0;if(!Number.isFinite(v))throw Error();return v/k;}));net={miles:scale(j.distances,1609.344),minutes:scale(j.durations,60)};
  }catch{if(mine!==epoch)return false;net=estimate(pts);}
  return true;
}
const spot=i=>{const p=nodes()[i];return p.x+','+p.y;},legKey=(a,b)=>spot(a)+'|'+spot(b);
async function loadLegs(){
  if(net?.estimated){lookFailed=true;return;}
  const mine=epoch,seen=new Set(),want=[];
  for(const d of [...(plan?.days??[]),...(plain?.days??[]).map(d=>drive(problem(),d.seq))])for(let i=1;i<d.events.length;i++){const a=d.events[i-1].node,b=d.events[i].node,k=legKey(a,b);if(!legs[k]&&!seen.has(k)){seen.add(k);want.push([a+','+b,k]);}}
  legJob?.abort();if(!want.length)return;const job=legJob=new AbortController();
  try{for(let k=0;k<want.length;k+=12){const part=want.slice(k,k+12),got=readLegs(part.map(w=>w[0]),await osrm(legRequest(part.map(w=>w[0]),nodes()),job.signal));if(mine!==epoch||job.signal.aborted)return;for(const [i,key] of part)if(got[i])legs[key]=got[i];drawMap();}}
  catch{if(!job.signal.aborted){lookFailed=true;drawNote();}}
}
const line=(a,b)=>{const n=nodes();return legs[legKey(a,b)]??[[n[a].x,n[a].y],[n[b].x,n[b].y]];};
// Cut a road line at a share of its length.
function cut(l,f){const seg=l.slice(1).map((p,i)=>Math.hypot((p[0]-l[i][0])*.79,p[1]-l[i][1])),want=f*seg.reduce((a,b)=>a+b,0);let sum=0;for(let i=0;i<seg.length;i++){if(sum+seg[i]>=want){const q=seg[i]?(want-sum)/seg[i]:0,p=[l[i][0]+q*(l[i+1][0]-l[i][0]),l[i][1]+q*(l[i+1][1]-l[i][1])];return {at:p,before:[...l.slice(0,i+1),p],after:[p,...l.slice(i+1)]};}sum+=seg[i];}return {at:l.at(-1),before:l,after:[]};}

/* ---------- changes and solving ---------- */
function stopWork(){worker?.terminate();worker=null;busy='';$('solve').textContent='Plan the charging';$('find').disabled=false;}
// level 0: only the battery changed. 1: the routes must be planned again. 2: a place moved, so roads too.
function changed(level){
  stopWork();run++;stopPlay();plan=null;view='plain';if(level>1){epoch++;net=null;lookFailed=false;legJob?.abort();}if(level)plain=null;
  clearTimeout(wait);if(level)wait=setTimeout(()=>start('plain'),level>1?900:250);say(level?'Updating the routes…':'');drawAll();
}
async function start(want){
  clearTimeout(wait);stopWork();stopPlay();const mine=++run;busy=want;
  if(!net){say('Looking up the roads…');if(!await roads()||mine!==run)return;}
  const p=problem(),error=evError(p);if(error){busy='';drawAll();return say(error,true);}
  if(want!=='plain')$('solve').textContent='Stop';say(want==='plain'?'Planning routes…':'Finding the best charging stops…');
  worker=new Worker('lab/ev-worker.mjs?v=2',{type:'module'});
  worker.onmessage=({data:d})=>{
    if(d.run!==run)return;
    if(d.kind==='plain'){plain=d.plan;if(want==='plain'){stopWork();view='plain';finish();}}
    else if(d.kind==='better'){plan=d.plan;view='plan';T=endTime();drawAll();}
    else if(d.kind==='try')say('Testing a new charger in '+name(d.stop)+' ('+d.k+' of '+d.of+')…');
    else if(d.kind==='placed')placed(d.best);
    else if(d.kind==='done'){plan=d.plan;view='plan';stopWork();finish();}
    else{stopWork();say(d.message,true);}
  };
  worker.onerror=()=>{stopWork();say('The planner could not start in this browser.',true);};
  worker.postMessage({problem:p,run:mine,seconds:val('seconds'),want,plan});if(want==='place')$('find').disabled=true;
}
function finish(){
  const p=problem(),out=days().filter(d=>stranded(p,d)).length,v=shown();
  if(view==='plain')say(out?(out===1?'1 van runs':out+' vans run')+' out of battery. Press “Plan the charging” to fix it.':'These routes fit in one charge. Try a smaller battery or a cold day.',!!out);
  else say('Done. No van runs out'+(v.missed.length?', but '+v.missed.length+' stop'+(v.missed.length>1?'s are':' is')+' out of reach.':'.'));
  loadLegs();T=view==='plain'?endTime():startTime();drawAll();if(view==='plan'&&!calm)play();
}
function placed(best){
  stopWork();if(!best.stop){plan=best.now;view='plan';finish();return say(plan.missed.length?'No single new charger reaches more stops. Try another van, a longer day or a smaller reserve.':'No new charger would save more than a few dollars on this day.');}
  const i=best.stop,s=stops[i-1],grow=m=>{const r=m.map(x=>[...x,x[i]]);r.push([...m[i],0]);return r;};
  chargers.push({name:'New charger, '+s.name,x:+(s.x+.012).toFixed(5),y:+(s.y+.012).toFixed(5),kw:150,price:.5});
  net={...net,miles:grow(net.miles),minutes:grow(net.minutes)};plan=best.plan;view='plan';finish();
  say('Best place found: '+s.name+'. '+(!best.gain?'It saves about '+money(best.saves)+' a day.':best.plan.missed.length?best.plan.missed.length+' stop'+(best.plan.missed.length>1?'s are':' is')+' still out of reach.':'Every stop is now served.'));
}

/* ---------- the day as a clock ---------- */
const startTime=()=>Math.min(...days().map(d=>d.start),1440),endTime=()=>Math.max(...days().map(d=>d.end),0);
function vanAt(p,d,t){
  const dead=stranded(p,d),stop=dead&&t>=dead.t;if(stop)t=dead.t;
  if(t<=d.start)return {e:p.battery,node:0,text:'at the depot'};
  for(const s of timeline(p,d))if(t<=s.t1){const f=s.t1>s.t0?Math.max(0,(t-s.t0)/(s.t1-s.t0)):1,e=s.e0+f*(s.e1-s.e0);return s.kind==='drive'?{e,from:s.from,to:s.to,f,dead:!!stop,text:stop?'out of battery before '+(s.to?name(s.to):'the depot'):'driving to '+(s.to?name(s.to):'the depot')}:{e,node:s.to,fill:s.kind==='charge',text:s.kind==='charge'?'charging at '+name(s.to):s.kind==='plug'?'plugging in at '+name(s.to):'at '+name(s.to)};}
  return {e:d.events.at(-1).out,node:0,text:'back at the depot'};
}
function stopPlay(){cancelAnimationFrame(timer);timer=0;$('play').textContent='Play the day';}
function play(){
  stopPlay();const a=startTime(),b=endTime();if(!(b>a))return;if(T>=b-1)T=a;$('play').textContent='Pause';let last=performance.now();
  const tick=now=>{T=Math.min(b,T+(now-last)*(b-a)/14000);last=now;drawMoment();if(T>=b)return stopPlay();timer=requestAnimationFrame(tick);};timer=requestAnimationFrame(tick);
}

/* ---------- map ---------- */
const BOLT='<svg viewBox="0 0 12 14" width="10" height="12" aria-hidden="true"><path d="M7 0 1 8h4l-1 6 7-9H7z" fill="currentColor"/></svg>',VAN='<svg viewBox="0 0 22 14" width="19" height="12" aria-hidden="true"><path d="M1 1h12v10H1zM14 4h4l3 3v4h-7z" fill="currentColor"/><circle cx="5" cy="11.500" r="2.300" fill="currentColor" stroke="#0005"/><circle cx="17" cy="11.500" r="2.300" fill="currentColor" stroke="#0005"/></svg>';
function initMap(){
  map=L.map('roadMap',{scrollWheelZoom:false,doubleClickZoom:false,zoomSnap:.25});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · Routes: <a href="https://project-osrm.org/">OSRM</a>'}).addTo(map);
  layer=L.layerGroup().addTo(map);vanLayer=L.layerGroup().addTo(map);fit();
  map.on('click',e=>{const x=+e.latlng.lng.toFixed(5),y=+e.latlng.lat.toFixed(5);
    if(adding==='stop'){if(stops.length>=MAX_STOPS)return say('This tool supports up to '+MAX_STOPS+' stops.',true);stops.push({name:'Stop '+(stops.length+1),x,y,load:300,early:480,late:1020,service:20});}
    else{if(chargers.length>=MAX_CHARGERS)return say('This tool supports up to '+MAX_CHARGERS+' chargers.',true);chargers.push({name:'Charger '+(chargers.length+1),x,y,kw:150,price:.5});}changed(2);});
}
const fit=()=>{map.invalidateSize();map.fitBounds(nodes().map(p=>[p.y,p.x]),{padding:[26,26]});};
function drawMap(){
  if(!map)return;layer.clearLayers();const p=problem(),ds=days(),lost=new Set(shown()?.missed??[]),flip=l=>l.map(([x,y])=>[y,x]);
  ds.forEach((d,v)=>{
    const color=COLORS[v%COLORS.length],dead=stranded(p,d);let past=false;
    for(let i=1;i<d.events.length;i++){
      const a=d.events[i-1].node,b=d.events[i].node,l=line(a,b),road=!!legs[legKey(a,b)],put=(l,bad)=>l.length>1&&L.polyline(flip(l),bad?{color:'#b23a24',weight:3,opacity:.6,dashArray:'3 8',interactive:false}:{color,weight:4.5,opacity:.85,dashArray:road?null:'9 6',interactive:false}).addTo(layer);
      if(!past&&dead&&dead.from===a&&dead.to===b){const c=cut(l,dead.part);put(c.before,false);put(c.after,true);past=true;}else put(l,past);
    }
    if(dead){let after=false;for(const e of d.events){if(e.type==='stop'&&e.arrive>dead.t)lost.add(e.node);}}
  });
  nodes().forEach((q,i)=>{
    const c=i>stops.length,bg=!i?'#14232c':c?'#ffd35c':lost.has(i)?'#b23a24':'#fffefa',fg=!i||(lost.has(i)&&!c)?'#fff':'#14232c';
    const icon=L.divIcon({className:'',iconSize:[24,24],iconAnchor:c?[-3,25]:[12,12],html:`<div style="display:grid;place-items:center;width:24px;height:24px;border-radius:${i&&!c?'50%':'5px'};background:${bg};color:${fg};border:1.6px solid #14232c;font:600 11.500px/1 Inter,sans-serif;box-sizing:border-box">${!i?'D':c?BOLT:i}</div>`});
    L.marker([q.y,q.x],{icon,draggable:true,title:q.name+(c?', '+q.kw+' kW charger':lost.has(i)?', not served':''),zIndexOffset:i?0:300}).on('dragend',e=>{const z=e.target.getLatLng();q.x=+z.lng.toFixed(5);q.y=+z.lat.toFixed(5);changed(2);}).addTo(layer);
  });
  drawMoment();
}
function drawMoment(){
  const p=problem(),ds=days();$('clock').value=T;$('clockText').textContent=ds.length?clock(T):'';
  if(map){vanLayer.clearLayers();ds.forEach((d,v)=>{const s=vanAt(p,d,T),q=nodes()[s.node??0],at=s.node==null?cut(line(s.from,s.to),s.f).at:[q.x,q.y],pc=Math.max(0,Math.round(100*s.e/p.battery));
    L.marker([at[1],at[0]],{interactive:false,keyboard:false,zIndexOffset:1000+v,icon:L.divIcon({className:'',iconSize:[0,0],html:`<div class="van-pin${s.dead?' empty':''}${s.fill?' fill':''}" style="--c:${COLORS[v%COLORS.length]}">${s.fill?BOLT:VAN}${s.dead?'Empty':pc+'%'}</div>`})}).addTo(vanLayer);});}
  for(const g of document.querySelectorAll('.pack svg')){const c=g.querySelector('.now'),x=g.scale(T);c.setAttribute('x1',x);c.setAttribute('x2',x);}
  const d=ds[Math.min(picked,ds.length-1)];if(d){const s=vanAt(p,d,T);$('info').textContent=clock(T)+' · Van '+(Math.min(picked,ds.length-1)+1)+' is '+s.text+' · '+num(Math.max(0,s.e))+' kWh left';}else $('info').textContent='';
}

/* ---------- battery charts ---------- */
const NS='http://www.w3.org/2000/svg',node=(to,tag,a,text)=>{const e=document.createElementNS(NS,tag);for(const k in a)e.setAttribute(k,a[k]);if(text!=null)e.textContent=text;to.append(e);return e;};
function drawPacks(){
  const root=$('packs'),p=problem(),ds=days();root.replaceChildren();$('packBox').hidden=!ds.length;if(!ds.length)return;
  const W=Math.max(280,root.clientWidth||700),left=34,right=10,a=Math.floor(startTime()/60)*60,b=Math.ceil(endTime()/60)*60,unit=Math.min(96/p.battery,190/(p.battery-Math.min(0,...ds.map(d=>d.low)))),top=13,zero=top+p.battery*unit,X=t=>left+(t-a)/(b-a)*(W-left-right),Y=e=>zero-e*unit;
  ds.forEach((d,v)=>{
    const low=Math.min(0,d.low),H=zero-low*unit+(low<0?16:8),color=COLORS[v%COLORS.length],dead=stranded(p,d),box=el('div','pack'),head=el('p'),title=el('b');title.style.setProperty('--c',color);title.append(el('i'),'Van '+(v+1));head.append(title);
    const n=d.events.filter(e=>e.type==='charge').length;
    if(dead){head.append(el('span','short','Runs out before '+(dead.to?name(dead.to):'the depot')+' at '+clock(dead.t)),el('span','',num(dead.short)+' kWh short'));}
    else head.append(el('span','',num(d.miles)+' miles · '+(n?n+' charging stop'+(n>1?'s':'')+', +'+num(d.charged)+' kWh':'no charging needed')+' · back with '+num(d.events.at(-1).in)+' kWh'));
    const last=v===ds.length-1,h=H+(last?17:0),svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox',`0 0 ${W} ${h}`);svg.style.height=h+'px';svg.setAttribute('role','img');svg.setAttribute('aria-label','Battery of van '+(v+1)+' through the day. '+head.textContent);svg.scale=X;
    if(low<0)node(svg,'rect',{x:left,y:zero,width:W-left-right,height:-low*unit+10,fill:'#fbe9e4'});
    for(let t=a;t<=b;t+=60){node(svg,'line',{x1:X(t),x2:X(t),y1:top,y2:H-4,stroke:'#e6e3d9'});if(last&&(t-a)%(W<520?180:120)===0)node(svg,'text',{x:X(t),y:h-3,'text-anchor':t===a?'start':t===b?'end':'middle',fill:'#5b676b'},clock(t));}
    node(svg,'line',{x1:left,x2:W-right,y1:Y(p.reserve),y2:Y(p.reserve),stroke:'#b87a16','stroke-dasharray':'4 4'});node(svg,'line',{x1:left,x2:W-right,y1:zero,y2:zero,stroke:'#14232c','stroke-width':1.4});
    node(svg,'text',{x:left-5,y:Y(p.battery)+4,'text-anchor':'end',fill:'#5b676b'},num(p.battery));node(svg,'text',{x:left-5,y:zero+4,'text-anchor':'end',fill:'#5b676b'},'0');
    const tl=timeline(p,d);let good=`M${X(d.start)} ${Y(p.battery)}`,bad='',area=`M${X(d.start)} ${zero}L${X(d.start)} ${Y(p.battery)}`,under='';
    for(const s of tl){
      if(s.e0>=0&&s.e1<0){const t=s.t0+s.e0/(s.e0-s.e1)*(s.t1-s.t0);good+=`L${X(t)} ${zero}`;area+=`L${X(t)} ${zero}Z`;bad=`M${X(t)} ${zero}L${X(s.t1)} ${Y(s.e1)}`;under=bad;}
      else if(bad){bad+=`L${X(s.t1)} ${Y(s.e1)}`;under+=`L${X(s.t1)} ${Y(s.e1)}`;}else{good+=`L${X(s.t1)} ${Y(s.e1)}`;area+=`L${X(s.t1)} ${Y(s.e1)}`;}
    }
    if(!bad)area+=`L${X(d.end)} ${zero}Z`;node(svg,'path',{d:area,fill:color,opacity:.13});if(under)node(svg,'path',{d:under+`L${X(d.end)} ${zero}Z`,fill:'#b23a24',opacity:.22});
    node(svg,'path',{d:good,fill:'none',stroke:color,'stroke-width':2.4,'stroke-linejoin':'round'});if(bad)node(svg,'path',{d:bad,fill:'none',stroke:'#b23a24','stroke-width':2.4,'stroke-linejoin':'round'});
    for(const s of tl){if(s.kind==='charge'){node(svg,'line',{x1:X(s.t0),x2:X(s.t1),y1:Y(s.e0),y2:Y(s.e1),stroke:'#e0a800','stroke-width':5,'stroke-linecap':'round'});node(svg,'text',{x:X(s.t1)+5,y:Math.max(10,Y(s.e1)-4),fill:'#6d5200','font-weight':600},'+'+num(s.e1-s.e0));}else if(s.kind==='stop')node(svg,'circle',{cx:X(s.t0),cy:Y(s.e0),r:3,fill:'#fffefa',stroke:s.e0<0?'#b23a24':color,'stroke-width':1.6});}
    if(dead)node(svg,'text',{x:Math.min(X(d.end)-2,W-right-2),y:Y(d.low)+13,'text-anchor':'end',fill:'#a3321f','font-weight':600},'−'+num(dead.short)+' kWh');
    node(svg,'line',{class:'now',y1:top-6,y2:H-4,stroke:'#14232c','stroke-width':1.5,opacity:.65});
    const move=e=>{const r=svg.getBoundingClientRect(),x=(e.clientX-r.left)*W/r.width;stopPlay();picked=v;T=Math.min(b,Math.max(a,a+(x-left)/(W-left-right)*(b-a)));drawMoment();};svg.addEventListener('pointermove',move);svg.addEventListener('pointerdown',move);
    box.append(head,svg);root.append(box);
  });
  $('clock').min=startTime();$('clock').max=endTime();$('clock').step='any';
}

/* ---------- numbers and tables ---------- */
function drawNote(){$('mapNote').textContent=net?.estimated?'Road service unavailable: distances are estimates':lookFailed?'Dashed lines: street path unavailable':'';}
function totals(ds,s,p){const sum=k=>ds.reduce((a,d)=>a+d[k],0),dead=ds.map(d=>stranded(p,d)),lost=dead.reduce((a,x)=>a+(x?.missed??0),0);return {served:stops.length-s.missed.length-lost,miles:sum('miles'),used:sum('used'),charged:sum('charged'),min:sum('chargeMin'),n:ds.reduce((a,d)=>a+d.events.filter(e=>e.type==='charge').length,0),out:dead.filter(Boolean).length,short:dead.reduce((a,x)=>a+(x?.short??0),0),cost:s.cost};}
function drawNumbers(){
  const p=problem(),s=shown(),ds=days(),t=s&&net?totals(ds,s,p):null,set=(id,v,text)=>{$(id).textContent=v;$(id+'Text').textContent=text;};
  $('vPlain').setAttribute('aria-pressed',view==='plain');$('vPlan').setAttribute('aria-pressed',view==='plan');$('vPlan').disabled=!plan;$('vPlain').disabled=!plain;$('play').disabled=!t;$('clock').disabled=!t;
  set('rServed',t?t.served+' / '+stops.length:'–','stops served');set('rOut',t?String(t.out):'–',t?.out===1?'van runs out of battery':'vans run out of battery');
  if(view==='plan'&&t){set('rEnergy','+'+num(t.charged)+' kWh','added at '+t.n+' charging stop'+(t.n===1?'':'s')+', '+num(t.min)+' min in total');set('rCost',money(t.cost),'driver time and charging');}
  else{set('rEnergy',t?num(t.short)+' kWh':'–','energy deficit');set('rCost',t?num(t.miles):'–','miles planned');}
  const far=view==='plan'&&plan&&!busy.match(/plan/)?plan.missed:[];$('reach').hidden=!(plan&&view==='plan'&&!busy);$('reachHead').textContent=far.length?'Out of reach: ':'Would another charger help?';$('reachText').textContent='';if(!far.length){$('reachWhy').textContent='Test a new 150 kW charger in each town and see which one saves the most.';$('find').hidden=chargers.length>=MAX_CHARGERS;}
  if(far.length){const names=far.map(name),slow=far.filter(i=>plain?.missed.includes(i)).length;$('reachText').textContent=names.length>1?names.slice(0,-1).join(', ')+' and '+names.at(-1):names[0];$('reachWhy').textContent=slow===far.length?'There is not enough time or space in these vans, even without charging. Try another van or longer hours.':'The planner found no way to serve this with the chargers on the map. See where one new 150 kW charger would help most.';$('find').hidden=slow===far.length||chargers.length>=MAX_CHARGERS;}
  const body=$('same');body.replaceChildren();if(!plain||!net)return;
  const a=totals(plain.days.map(d=>drive(p,d.seq)),plain,p),z=plan?totals(plan.days,plan,p):null,dies=stops.length-plain.missed.length,row=(k,x,y,w)=>{const tr=el('tr');[k,x,y,w].forEach((v,i)=>tr.append(el(i?'td':'th',i===3?'on':'',v)));body.append(tr);};
  row('Stops served',String(dies),String(a.served),z?String(z.served):'–');row('Miles',num(a.miles),a.out?'–':num(a.miles),z?num(z.miles):'–');row('Charging on the road','–','none',z?num(z.charged)+' kWh, '+num(z.min)+' min':'–');row('Cost of the day',money(plain.cost),a.out?'vans stranded':money(plain.days.reduce((q,d)=>q+drive(p,d.seq).cost,0)),z?money(z.cost):'–');row('Cost per stop',dies?'$'+num(plain.cost/dies,2):'–',a.out?'–':'$'+num(plain.days.reduce((q,d)=>q+drive(p,d.seq).cost,0)/a.served,2),z?.served?'$'+num(z.cost/z.served,2):'–');
}
function drawPlan(){
  $('planBox').hidden=!(plan&&view==='plan'&&!busy);if($('planBox').hidden)return;const pick=$('dayPick');pick.replaceChildren(...plan.days.map((_,i)=>new Option('Van '+(i+1),i)));picked=Math.min(picked,plan.days.length-1);pick.value=picked;
  $('planRows').replaceChildren(...rows(picked).map(r=>{const tr=el('tr');r.forEach(v=>tr.append(el('td','',v)));return tr;}));
}
const rows=v=>{const ev=plan.days[v].events,p=problem();return ev.map((e,i)=>[clock(i?e.arrive:e.leave),name(e.node),i===0?'Leave the depot':i===ev.length-1?'Return':e.type==='charge'?'Charge '+num(e.kwh)+' kWh, '+num(e.leave-e.arrive)+' min':'Deliver'+(e.begin-e.arrive>1?' after waiting '+num(e.begin-e.arrive)+' min':''),num(100*e.in/p.battery)+'%'+(e.type==='charge'?' → '+num(100*e.out/p.battery)+'%':'')]);};
function drawTables(){
  const field=(o,k,type,label,level,save=v=>v,show=v=>v)=>{const i=Object.assign(el('input'),{type,value:show(o[k])});if(type==='number'){i.min=0;i.step='any';}i.setAttribute('aria-label',label);i.onchange=()=>{const v=save(i.value);if(type!=='text'&&(i.value===''||!Number.isFinite(v)||v<0)||(k==='kw'&&!(v>0))){i.value=show(o[k]);return;}o[k]=v;changed(level);};const td=el('td');td.append(i);return td;};
  const kill=(list,i,n)=>{const td=el('td'),b=Object.assign(el('button','','Remove'),{type:'button',onclick:()=>{list.splice(i,1);changed(2);}});b.setAttribute('aria-label','Remove '+n);td.append(b);return td;};
  $('stopRows').replaceChildren(...stops.map((s,i)=>{const tr=el('tr');tr.append(field(s,'name','text','Name of stop '+(i+1),1),field(s,'early','time',s.name+' opens',1,parseClock,clock),field(s,'late','time',s.name+' closes',1,parseClock,clock),field(s,'service','number',s.name+' service minutes',1,Number),field(s,'load','number',s.name+' load in pounds',1,Number),kill(stops,i,s.name));return tr;}));
  $('chargerRows').replaceChildren(...chargers.map((s,i)=>{const tr=el('tr');tr.append(field(s,'name','text','Name of charger '+(i+1),0),field(s,'kw','number',s.name+' power in kilowatts',0,Number),field(s,'price','number',s.name+' price per kilowatt hour',0,Number),kill(chargers,i,s.name));return tr;}));
}
function drawAll(){const p=problem();$('batteryText').textContent=num(p.battery)+' kWh, about '+num(p.battery/p.perMile)+' miles';drawNote();drawPacks();drawMap();drawNumbers();drawPlan();drawTables();}

/* ---------- events ---------- */
$('battery').oninput=()=>{if(plan||busy)changed(0);else{if(plain)finishLive();drawAll();}};
function finishLive(){const p=problem(),out=days().filter(d=>stranded(p,d)).length;say(out?(out===1?'1 van runs':out+' vans run')+' out of battery. Press “Plan the charging” to fix it.':'These routes fit in one charge.',!!out);}
for(const id of ['perMile','reserve','vanKw','wage','depotPrice','diesel','mpg','cold'])$(id).onchange=()=>{changed(id==='wage'||id==='diesel'||id==='mpg'?1:0);if(plain&&net&&!evError(problem()))finishLive();else if(net&&evError(problem()))say(evError(problem()),true);};
for(const id of ['vans','capacity','open','close'])$(id).onchange=()=>changed(1);
$('solve').onclick=()=>{if(busy==='plan'||busy==='place'){run++;const keep=plan;stopWork();if(keep){view='plan';finish();say('Stopped. This is the best plan found so far.');}else say('Stopped.');return;}start('plan');};
$('find').onclick=()=>start('place');
$('vPlain').onclick=()=>{stopPlay();view='plain';T=endTime();finishLive();drawAll();};$('vPlan').onclick=()=>{stopPlay();view='plan';T=endTime();say('');drawAll();};
$('play').onclick=()=>timer?stopPlay():play();$('clock').oninput=()=>{const v=val('clock');stopPlay();T=v;drawMoment();};
for(const b of document.querySelectorAll('#adding button'))b.onclick=()=>{adding=b.dataset.add;for(const c of document.querySelectorAll('#adding button'))c.setAttribute('aria-pressed',c===b);};
$('dayPick').onchange=()=>{picked=val('dayPick');drawPlan();drawMoment();};
$('reset').onclick=()=>{depot=copy(DEPOT);stops=copy(STOPS);chargers=copy(CHARGERS);changed(2);fit();};
$('download').onclick=()=>{const q=v=>{let s=String(v);if(/^[=+\-@]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';},csv=[['Van','Time','Place','Action','Battery'],...plan.days.flatMap((_,v)=>rows(v).map(r=>['Van '+(v+1),...r]))].map(r=>r.map(q).join(',')).join('\r\n'),a=Object.assign(document.createElement('a'),{href:URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv'})),download:'ev-fleet-plan.csv'});a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);};
let wide=innerWidth;addEventListener('resize',()=>{if(innerWidth!==wide){wide=innerWidth;drawPacks();drawMoment();}});
try{await loadLeaflet();initMap();}catch{$('roadMap').textContent='The map could not be loaded. The planner still works below.';}
drawAll();start('plain');
