import {seeded,distance} from '../routeopt/engine.mjs';
import {routeArrowPositions} from '../routeopt/route-arrows.mjs';
import {legsFromRoutes,legsOf,legRequest,readLegs} from './road-legs.mjs';
import {MAX_CUSTOMERS,tspError,tourCost,looseSchedule,sampleWindows} from './tsp-engine.mjs';

const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
const OSRM='https://router.project-osrm.org',MIN_PER_UNIT=.5,ROAD_MAX=24;
const COLORS=['#196357','#b87a16','#5a57b0','#b23a24','#2f6fa8','#8a4f86','#5d7a1f','#3c4a52'];
const NAMES={local:'Local search',sa:'Simulated annealing',exact:'Exact'};
const LIMITS={local:15,sa:3,exact:30};
const calm=matchMedia('(prefers-reduced-motion: reduce)');
let pts=[],windows=null,net=null,demo=null,seed=31,worker=null,frames=[],at=-1,result=null,compared={},timer=0,map=null,layer=null,arrows=null,arrowLines=[],legs={},legState='',epoch=0,legJob=null,lastCall=0;

const road=()=>$('place').value==='road';
const timed=()=>$('useWindows').checked;
const goal=()=>road()?$('goal').value:'distance';
const unitName=()=>road()?(goal()==='distance'?'mi':'min'):'units';
const num=(v,d=1)=>v.toLocaleString(undefined,{minimumFractionDigits:d,maximumFractionDigits:d});
const clock=m=>{const t=Math.round(m);return String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');};
const parseClock=v=>{const m=/^(\d\d):(\d\d)/.exec(v);return m?m[1]*60+ +m[2]:NaN;};
const matrix=()=>road()?net?.[goal()]??null:null;
const travel=()=>road()?net?.duration??null:pts.map(a=>pts.map(b=>distance(a,b)*MIN_PER_UNIT));
const timing=()=>timed()&&travel()?{travel:travel(),windows}:null;
const label=i=>i?String(i):'Start';
const method=()=>document.querySelector('input[name=method]:checked').value;
function say(text,bad=false){$('status').textContent=text;$('status').classList.toggle('bad',bad);}

/* ---------- instance ---------- */
function randomMap(){
  const rng=seeded(seed),n=Number($('count').value),out=[{x:50,y:30}];let tries=0;
  while(out.length<=n){const p={x:3+rng()*94,y:4+rng()*52};if(tries++>4000||out.every(q=>distance(p,q)>5.5))out.push(p);}
  pts=out;
}
async function loadPlace(){
  $('planeFields').hidden=road();$('roadFields').hidden=!road();$('plot').toggleAttribute('hidden',road());$('roadMap').hidden=!road();
  if(road()){
    try{
      demo??=await (await fetch('routeopt/wichita-demo.json')).json();
      await loadLeaflet();
      if(!road())return;
      pts=demo.points.map(p=>({x:p.x,y:p.y,name:p.name}));net={distance:demo.distance,duration:demo.duration};legs=legsFromRoutes(demo.geometries,demo.points);
    }catch{say('The road map could not be loaded. Try the open plane instead.',true);$('place').value='plane';return loadPlace();}
  }else{net=null;randomMap();}
  changed(true);if(road())fit();
}
function makeWindows(){
  if(!timed()){windows=null;return;}
  const t=travel();
  windows=t?sampleWindows(pts,t,seeded(seed+100),road()?10:5):pts.map((_,i)=>({early:480,late:1020,service:i?10:0}));
}
// Call after any edit. Old results no longer describe the problem on screen.
function changed(newWindows=false){
  stopWorker();stopPlay();epoch++;legJob?.abort();legState='';result=null;frames=[];at=-1;compared={};
  if(newWindows)makeWindows();
  if(timed()&&windows)while(windows.length<pts.length)windows.push({early:windows[0].early,late:windows[0].late,service:road()?10:5});
  say(road()&&!net?'Stops changed. Road distances will be looked up when you solve.':'');
  drawAll();
}
function movePoint(i,x,y){
  const p={...pts[i],x,y};delete p.name;pts[i]=p;
  for(const k in legs)if(k.split(',').includes(String(i)))delete legs[k];
  if(road())net=null;changed();
}
function addPoint(x,y){
  const max=road()?ROAD_MAX:MAX_CUSTOMERS;
  if(pts.length>max)return say('This map supports up to '+max+' stops.',true);
  pts.push({x,y});if(road())net=null;changed();
}
function removePoint(i){pts.splice(i,1);windows?.splice(i,1);legs={};if(road())net=null;changed();}

/* ---------- roads ---------- */
function loadLeaflet(){
  if(window.L)return Promise.resolve();
  return new Promise((ok,fail)=>{
    const css=Object.assign(document.createElement('link'),{rel:'stylesheet',href:'routeopt/vendor/leaflet/leaflet.css'});
    const js=Object.assign(document.createElement('script'),{src:'routeopt/vendor/leaflet/leaflet.js',onload:ok,onerror:fail});
    document.head.append(css,js);
  });
}
async function osrm(path,signal){
  // The public service asks for at most one request per second.
  const pause=lastCall+1100-Date.now();lastCall=Date.now()+Math.max(0,pause);if(pause>0)await new Promise(ok=>setTimeout(ok,pause));signal?.throwIfAborted();
  const wait=AbortSignal.timeout(20000),r=await fetch(OSRM+path,{signal:signal?AbortSignal.any([signal,wait]):wait});
  if(!r.ok)throw Error('Road service returned '+r.status);
  const j=await r.json();if(j.code!=='Ok')throw Error('Road service could not connect these stops');return j;
}
async function buildMatrix(){
  const mine=epoch,j=await osrm('/table/v1/driving/'+pts.map(p=>p.x+','+p.y).join(';')+'?annotations=distance,duration');
  if(mine!==epoch)return false;
  const scale=(m,k)=>m.map((r,a)=>r.map((v,b)=>{if(a===b)return 0;if(!Number.isFinite(v))throw Error('Some stops cannot be reached by road');return v/k;}));
  net={distance:scale(j.distances,1609.344),duration:scale(j.durations,60)};return true;
}
// Fetch any missing street paths, final tour first. Costs never depend on this.
async function loadLegs(){
  const mine=epoch,wanted=[...new Set([...frames].reverse().flatMap(f=>f.cycles.flatMap(legsOf)))].filter(k=>!legs[k]);
  legJob?.abort();if(!wanted.length){legState='';return;}
  const job=legJob=new AbortController();legState='loading';
  try{
    for(let k=0;k<wanted.length;k+=40){
      const part=wanted.slice(k,k+40),got=readLegs(part,await osrm(legRequest(part,pts),job.signal));
      if(mine!==epoch||job.signal.aborted)return;
      Object.assign(legs,got);if(!timer)draw();
    }
    legState=wanted.every(k=>legs[k])?'':'failed';
  }catch(e){if(mine!==epoch||job.signal.aborted)return;legState='failed';}
  draw();
}

/* ---------- solving ---------- */
function stopWorker(){worker?.terminate();worker=null;$('solve').textContent='Solve';}
async function solve(){
  if(worker){// stop, keeping the best complete tour seen
    stopWorker();
    const f=frames.findLast(f=>!f.relaxed&&f.cycles.length===1&&f.late<1e-6);
    if(f)finish({tour:f.cycles[0].slice(1),cost:f.cost,late:0,feasible:true,lowerBound:null,runtime:null,status:'Stopped early: best tour so far'},false);
    else say('Stopped before a complete tour was found.');
    return;
  }
  stopPlay();
  if(road()&&!net&&pts.length>3){
    say('Looking up road distances…');$('solve').disabled=true;
    try{if(!await buildMatrix())return;}catch(e){say('Road distances are unavailable right now ('+e.message+'). Try again, or use the open plane.',true);return;}
    finally{$('solve').disabled=false;}
  }
  const error=tspError(pts,matrix(),timing());if(error)return say(error,true);
  const m=method(),seconds=Number($('limit').value),started=performance.now();
  frames=[];at=-1;result=null;legJob?.abort();$('solve').textContent='Stop';say('Solving…');
  worker=new Worker('lab/tsp-worker.mjs',{type:'module'});
  worker.onmessage=({data})=>{
    if(data.type==='frame'){frames.push(data.frame);if(performance.now()-started>1200){at=frames.length-1;draw();}}
    else if(data.type==='result'){stopWorker();compared[m]=data.result;finish(data.result,performance.now()-started<2500&&frames.length>1);}
    else{stopWorker();say(data.message,true);}
  };
  worker.onerror=()=>{stopWorker();say('The solver could not start in this browser.',true);};
  worker.postMessage({pts:pts.map(({x,y})=>({x,y})),method:m,seconds,seed:42,matrix:matrix(),timing:timing()});
}
async function finish(r,replay){
  result=r;
  if(r.tour){const last=frames.at(-1);if(!last||last.relaxed||last.cycles.length>1||Math.abs(last.cost-r.cost)>1e-6)frames.push({cycles:[[0,...r.tour]],cost:r.cost,late:r.late,note:'Best tour'});}
  say(r.status+(r.runtime==null?'.':' ('+(r.runtime<.1?'under 0.1':num(r.runtime))+' s).'),!r.feasible);
  at=frames.length-1;
  const animate=replay&&!calm.matches,mine=epoch;
  if(road()&&frames.length){
    const ready=loadLegs();
    // Give the street paths a moment to arrive so the replay follows the roads.
    if(animate){at=0;drawAll();await Promise.race([ready,new Promise(ok=>setTimeout(ok,6000))]);if(mine!==epoch||result!==r)return;}
  }
  if(animate)play();
  drawAll();
}

/* ---------- playback ---------- */
function stopPlay(){clearTimeout(timer);timer=0;$('play').textContent='Replay';}
function play(){
  stopPlay();at=0;$('play').textContent='Pause';
  const pace=Math.max(90,Math.min(900,4200/frames.length)),tick=()=>{
    draw();if(at>=frames.length-1){stopPlay();if(road())drawArrows();return;}
    timer=setTimeout(()=>{at++;tick();},pace);
  };
  tick();
}

/* ---------- drawing ---------- */
const listed=()=>({cycles:[pts.map((_,i)=>i)],cost:road()&&!net?null:tourCost(pts.slice(1).map((_,i)=>i+1),pts,matrix()),note:'Stops in listed order',start:true});
const current=()=>frames[at]??listed();
function lateStops(f){const t=timing();if(!t||f.cycles.length>1)return new Set();return new Set(looseSchedule(f.cycles[0].slice(1),t).stops.filter(s=>s.late>1e-6).map(s=>s.id));}
function node(tag,attrs,text){const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);if(text!=null)e.textContent=text;return e;}
function geometry(){const r=$('plot').getBoundingClientRect(),w=r.width||700,h=r.height||420,s=Math.min(w/100,h/60);return {w,h,s,ox:(w-100*s)/2,oy:(h-60*s)/2};}
function draw(){
  const f=current(),late=lateStops(f);
  $('mapTitle').textContent=f.note;
  $('mapNote').textContent=f.cost==null?'':num(f.cost)+' '+unitName()+(f.relaxed?' (lower bound)':'')+(f.late>1e-6?' · '+num(f.late,0)+' min late in total':'')+(road()&&legState&&f.cycles.some(c=>legsOf(c).some(k=>!legs[k]))?(legState==='loading'?' · loading streets…':' · dashed: street path unavailable'):'');
  $('player').hidden=frames.length<2;$('step').max=Math.max(0,frames.length-1);$('step').value=Math.max(0,at);$('stepText').textContent='Step '+(at+1)+' of '+frames.length;
  road()?drawRoad(f,late):drawPlane(f,late);
}
function drawPlane(f,late){
  const svg=$('plot'),{w,h,s,ox,oy}=geometry(),X=p=>ox+p.x*s,Y=p=>oy+p.y*s;
  svg.setAttribute('viewBox',`0 0 ${w} ${h}`);svg.replaceChildren();
  f.cycles.forEach((c,k)=>{
    const color=f.start?'#9aa6a3':f.cycles.length>1?COLORS[k%COLORS.length]:COLORS[0];
    if(c.length>1)svg.append(node('polygon',{points:c.map(i=>X(pts[i]).toFixed(1)+','+Y(pts[i]).toFixed(1)).join(' '),fill:f.cycles.length>1?color+'1f':'none',stroke:color,'stroke-width':f.start?1.5:3,'stroke-linejoin':'round'}));
  });
  const r=w<480?7:10;
  pts.forEach((p,i)=>{
    const g=node('g',{'data-i':i,style:'cursor:grab;touch-action:none'});
    g.append(node('circle',{cx:X(p),cy:Y(p),r:r+7,fill:'transparent'}));
    if(i)g.append(node('circle',{cx:X(p),cy:Y(p),r,fill:late.has(i)?'#b23a24':'#fffefa',stroke:late.has(i)?'#b23a24':'#14232c','stroke-width':1.6}));
    else g.append(node('rect',{x:X(p)-r-1,y:Y(p)-r-1,width:2*r+2,height:2*r+2,rx:3,fill:'#b87a16'}));
    g.append(node('text',{x:X(p),y:Y(p)+r*.38,'text-anchor':'middle','font-size':r+.5,'font-weight':600,fill:i&&!late.has(i)?'#14232c':'#fff','pointer-events':'none'},i||'S'));
    svg.append(g);
  });
}
function initMap(){
  if(map)return;
  map=L.map('roadMap',{scrollWheelZoom:false,doubleClickZoom:false});
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · Routes: <a href="https://project-osrm.org/">OSRM</a>'}).addTo(map);
  layer=L.layerGroup().addTo(map);arrows=L.layerGroup().addTo(map);map.on('zoomend moveend resize',drawArrows);map.setView([37.6872,-97.3375],11);
  map.on('click',e=>addPoint(Math.round(e.latlng.lng*1e6)/1e6,Math.round(e.latlng.lat*1e6)/1e6));
}
function fit(){map.invalidateSize();map.fitBounds(pts.map(p=>[p.y,p.x]),{padding:[36,36]});}
function drawRoad(f,late){
  initMap();layer.clearLayers();
  arrowLines=[];
  f.cycles.forEach((c,k)=>{
    const color=f.start?'#5f6d69':COLORS[f.cycles.length>1?k%COLORS.length:0],whole=[];
    for(const key of legsOf(c)){
      const [a,b]=key.split(',').map(Number),line=(legs[key]??[[pts[a].x,pts[a].y],[pts[b].x,pts[b].y]]).map(([x,y])=>[y,x]);
      L.polyline(line,{color,weight:f.start?3:5,opacity:.85,dashArray:legs[key]?null:'7 8',interactive:false}).addTo(layer);whole.push(...line);
    }
    if(whole.length)arrowLines.push({line:whole,color});
  });
  if(!timer)drawArrows();else arrows.clearLayers();
  pts.forEach((p,i)=>{
    const bg=i?(late.has(i)?'#b23a24':'#fffefa'):'#b87a16',fg=i&&!late.has(i)?'#14232c':'#fff';
    const icon=L.divIcon({className:'',iconSize:[26,26],html:`<div style="width:26px;height:26px;border-radius:${i?'50%':'4px'};background:${bg};color:${fg};border:1.6px solid #14232c;font:600 12px/23px Inter,sans-serif;text-align:center;box-sizing:border-box">${i||'S'}</div>`});
    L.marker([p.y,p.x],{icon,draggable:true,title:i?'Stop '+i:'Start'}).on('dragend',e=>{const q=e.target.getLatLng();movePoint(i,Math.round(q.lng*1e6)/1e6,Math.round(q.lat*1e6)/1e6);}).addTo(layer);
  });
}
// Same arrow spacing as BassRouting.
function drawArrows(){
  if(!arrows||!road())return;arrows.clearLayers();
  const size=map.getSize(),stops=pts.map(p=>map.latLngToContainerPoint([p.y,p.x])),used=[],close=(p,q,d)=>Math.hypot(p.x-q.x,p.y-q.y)<d;
  for(const {line,color} of arrowLines)for(const p of routeArrowPositions(line.map(q=>map.latLngToContainerPoint(q)),size.x,size.y,{spacing:64,phase:24,padding:12})){
    if(stops.some(q=>close(p,q,20))||used.some(q=>close(p,q,19)))continue;used.push(p);
    const path=(c,w)=>`<path d="M5 4 13 10 5 16" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
    const html=`<svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" style="display:block;transform:rotate(${p.angle}deg)">${path('#fff',6)}${path(color,3)}</svg>`;
    L.marker(map.containerPointToLatLng([p.x,p.y]),{icon:L.divIcon({className:'',html,iconSize:[20,20],iconAnchor:[10,10]}),interactive:false,keyboard:false,zIndexOffset:-2000}).addTo(arrows);
  }
}
function drawReadout(){
  const r=result?.tour?result:null,base=listed().cost,u=unitName();
  $('rLength').textContent=r?num(r.cost)+' '+u:'–';
  $('rSaved').textContent=r&&base?Math.round(100*(1-r.cost/base))+'%':'–';
  const bound=Math.max(...Object.values(compared).map(c=>c.lowerBound??0),0);
  $('rGap').textContent=r&&bound&&r.feasible?num(Math.max(0,100*(r.cost-bound)/r.cost))+'%':'–';
  $('rGapText').textContent=r&&bound?'at most this far above the shortest possible':'run Exact to measure the gap to the best possible';
  const late=r&&timed()?looseSchedule(r.tour,timing()).stops.filter(s=>s.late>1e-6).length:0;
  $('rStops').textContent=r?(timed()?(pts.length-1-late)+' / '+(pts.length-1):String(pts.length-1)):'–';
  $('rStopsText').textContent=timed()?'stops served on time':'stops visited once';
  const body=$('compare');body.replaceChildren();
  for(const m in NAMES){
    const c=compared[m],tr=document.createElement('tr'),gap=c?.feasible&&bound?num(Math.max(0,100*(c.cost-bound)/c.cost))+'%':'–';
    for(const v of [NAMES[m],c?(c.feasible?num(c.cost)+' '+u:'No valid tour'):'Not run',gap,c?(c.runtime<.1?'<0.1':num(c.runtime))+' s':'–']){const td=document.createElement('td');td.textContent=v;tr.append(td);}
    body.append(tr);
  }
}
function drawSchedule(){
  const show=timed()&&!!result?.tour;$('scheduleBox').hidden=!show;if(!show)return;
  const t=timing(),s=looseSchedule(result.tour,t),a=windows[0].early,b=Math.max(windows[0].late,s.returnTime),pc=v=>100*(v-a)/(b-a)+'%';
  const root=$('gantt');root.replaceChildren();
  const bar=(track,cls,from,to)=>{if(to<from)return;const i=document.createElement('i');i.className=cls;i.style.left=pc(Math.max(a,from));i.style.width=100*(to-Math.max(a,from))/(b-a)+'%';track.append(i);};
  for(const x of s.stops){
    const w=windows[x.id],row=document.createElement('div'),name=document.createElement('span'),track=document.createElement('div'),time=document.createElement('span');
    row.className='g-row';track.className='g-track';name.textContent='Stop '+x.id;
    bar(track,'g-win',w.early,w.late);if(x.start>x.arrival+.01)bar(track,'g-wait',x.arrival,x.start);bar(track,x.late>1e-6?'g-late':'g-serve',x.start,x.departure);
    time.textContent=clock(x.start)+(x.late>1e-6?' late':x.start>x.arrival+.5?' waited':'');
    row.append(name,track,time);root.append(row);
  }
  $('scheduleText').textContent='Leaves at '+clock(a)+' and is back at '+clock(s.returnTime)+(s.returnLate>1e-6?', after closing time.':'.');
}
function drawTable(){
  const body=$('stops');body.replaceChildren();for(const c of document.querySelectorAll('.tw'))c.hidden=!timed();
  pts.forEach((p,i)=>{
    const tr=document.createElement('tr'),cell=(e,cls)=>{const td=document.createElement('td');if(cls)td.className=cls;td.append(e);tr.append(td);};
    cell(label(i));cell(p.name||(road()?p.y.toFixed(4)+', '+p.x.toFixed(4):num(p.x,0)+', '+num(p.y,0)));
    if(timed()){
      const w=windows[i];
      for(const k of ['early','late']){
        const input=Object.assign(document.createElement('input'),{type:'time',value:clock(w[k])});input.setAttribute('aria-label',(i?'Stop '+i:'Start')+(k==='early'?' opens':' closes'));
        input.onchange=()=>{const v=parseClock(input.value);if(Number.isFinite(v)){w[k]=v;changed();}else input.value=clock(w[k]);};cell(input);
      }
      if(i){const input=Object.assign(document.createElement('input'),{type:'number',min:0,max:240,value:w.service});input.setAttribute('aria-label','Stop '+i+' service minutes');
        input.onchange=()=>{const v=Number(input.value);if(input.value!==''&&v>=0&&v<=240){w.service=v;changed();}else input.value=w.service;};cell(input);}else cell('–');
    }
    if(i){const b=Object.assign(document.createElement('button'),{type:'button',textContent:'Remove',onclick:()=>removePoint(i)});b.setAttribute('aria-label','Remove stop '+i);cell(b);}else cell('');
    body.append(tr);
  });
  $('stopCount').textContent=pts.length-1+' stops and a start';
}
function drawAll(){draw();drawReadout();drawSchedule();drawTable();}

/* ---------- events ---------- */
let drag=null;
const toPlane=e=>{const b=$('plot').getBoundingClientRect(),{s,ox,oy}=geometry();return {x:Math.min(98,Math.max(2,(e.clientX-b.left-ox)/s)),y:Math.min(58,Math.max(2,(e.clientY-b.top-oy)/s))};};
$('plot').addEventListener('pointerdown',e=>{const g=e.target.closest('[data-i]');if(g){drag={i:+g.dataset.i,moved:false,x:e.clientX,y:e.clientY,from:pts[+g.dataset.i]};$('plot').setPointerCapture(e.pointerId);}});
$('plot').addEventListener('pointermove',e=>{if(!drag||(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4))return;if(!drag.moved){drag.moved=true;changed();}pts[drag.i]={...pts[drag.i],...toPlane(e)};draw();});
$('plot').addEventListener('pointerup',()=>{if(drag){const d=drag;setTimeout(()=>{drag=null;});if(d.moved)changed();}});
$('plot').addEventListener('pointercancel',()=>{if(drag?.moved){pts[drag.i]=drag.from;changed();}drag=null;});
$('plot').addEventListener('click',e=>{if(drag||e.target.closest('[data-i]'))return;const p=toPlane(e);addPoint(p.x,p.y);});
$('place').onchange=loadPlace;
$('count').onchange=()=>{randomMap();changed(true);};
$('shuffle').onclick=()=>{seed++;randomMap();changed(true);};
$('goal').onchange=()=>changed();
$('useWindows').onchange=()=>{$('windowHint').hidden=!timed();changed(true);};
for(const r of document.querySelectorAll('input[name=method]'))r.onchange=()=>{$('limit').value=LIMITS[method()];};
$('solve').onclick=solve;
$('play').onclick=()=>timer?stopPlay():play();
$('step').oninput=()=>{const v=+$('step').value;stopPlay();at=v;draw();};
let resizing=0;addEventListener('resize',()=>{cancelAnimationFrame(resizing);resizing=requestAnimationFrame(()=>{if(!road())draw();});});
await loadPlace();
if(!calm.matches)setTimeout(()=>{if(!worker&&!frames.length)solve();},900);
