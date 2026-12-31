import {publicPlaceSearchUrl,parsePublicPlaces} from './geocoding.mjs';
import {validRoadShape,missingRoadShapes,loadRoadShapes} from './road-shapes.mjs';
import {mdInputError,validateMD,buildMDLP,mdCost} from './multidepot.mjs';
import {fleetError,fleetInputError,validateFleet,fleetRouteCost,buildFleetLP} from './fleet.mjs';
import {distance,routeDistance,validate,inputError,seeded,buildLP,matrixError,routeSchedule,timingError} from './engine.mjs';
import {routeArrowPositions} from './route-arrows.mjs';
const $=id=>document.getElementById(id);
const colors=['#087f8c','#e88741','#6967c8','#d24f70','#258b62','#3076bc','#b78c15','#805b9c','#4c7f91','#af613c'];
let pts=[],result=null,worker=null,running=false,history=[],selected=-1,selectedRoute=-1,addMode=false,transform,variation=0,activeRun=null,clock=null;
let demo,network=null,geo=null,geoLayers=null,geoArrows=null,geoPaths=[],fitPending=false,placement=null,networkEpoch=0,fetching=false,geometryJob=null,geometryFailure=null,tileFailure=false;
const road=()=>$('mode').value==='road';
const objective=()=>$('objective').value;
const multiEnabled=()=>$('multiEnabled').checked;
const isDepot=i=>i===0||!!pts[i]?.depot;
const depotIds=()=>pts.map((_,i)=>i).filter(isDepot);
const customerIds=()=>pts.map((_,i)=>i).filter(i=>!isDepot(i));
const customerCount=()=>customerIds().length;
const home=i=>result?.routeDepots?.[i]??0;
const routeSeq=(r,i)=>[home(i),...r,home(i)];
const timed=()=>$('windowsEnabled').checked;
const heterogeneous=()=>$('fleetEnabled').checked;
const siteEnabled=()=>heterogeneous()&&$('siteEnabled').checked;
const blocked=(p,i)=>p.blockedTypes?.includes(i)===true;
const accessData=()=>siteEnabled()?pts.map((p,j)=>fleetTypes.map((_,f)=>isDepot(j)||!blocked(p,f))):null;
function updateAccessUI(){
 const on=siteEnabled();$('siteControls').hidden=!on;$('accessHint').hidden=!on;
 $('siteExtension').classList.toggle('active',on);$('siteExtension').innerHTML=on?'<span class="check">✓</span> Site accessibility <span>Enabled</span>':'<span class="lock">○</span> Site accessibility <span>Optional</span>';
 document.querySelector('.workspace').classList.toggle('access-mode',on);
 const restricted=on?customerIds().filter(i=>pts[i].blockedTypes?.length).length:0;
 $('accessCount').textContent=restricted?restricted+' of '+customerCount()+' customers have type restrictions.':'All customers allow all vehicle types.';
 $('resetAccess').disabled=!restricted;
}
function remapAccess(previous,next){
 const map=new Map(next.map((f,i)=>[f.name.trim().toLowerCase(),i]));
 for(const p of pts)p.blockedTypes=(p.blockedTypes||[]).map(i=>map.get(previous?.[i]?.name.trim().toLowerCase())).filter(i=>i!==undefined);
}
let fleetTypes=null;
const money=v=>Number.isFinite(v)?'$'+fmt(v,2):'—';
const mdTypes=()=>heterogeneous()?fleetTypes:[{name:'Vehicle',capacity:Number($('capacity').value),fixed:0,rate:1}];
function ensureDepotCounts(){for(const i of depotIds()){const p=pts[i];p.vehicleCount??=i===0?Number($('vehicles').value):1;if(fleetTypes){p.counts??=fleetTypes.map((f,t)=>i===0?f.count:t===0?1:0);p.counts=p.counts.slice(0,fleetTypes.length);while(p.counts.length<fleetTypes.length)p.counts.push(0);}}}
function multiConfig(){if(!multiEnabled())return null;ensureDepotCounts();const ds=depotIds();return {depots:ds,types:mdTypes().map(f=>({...f})),counts:ds.map(i=>heterogeneous()?pts[i].counts.slice():[pts[i].vehicleCount])};}
const totalTypeCounts=()=>{const md=multiConfig();return md?md.types.map((_,t)=>md.counts.reduce((s,r)=>s+r[t],0)):null;};
const fleetCapacity=()=>{const md=multiConfig();return md?md.counts.reduce((s,r)=>s+r.reduce((a,n,t)=>a+n*md.types[t].capacity,0),0):heterogeneous()?(fleetTypes||[]).reduce((s,f)=>s+f.capacity*f.count,0):Number($('capacity').value)*Number($('vehicles').value);};
const fleetCount=()=>{const md=multiConfig();return md?md.counts.flat().reduce((s,n)=>s+n,0):heterogeneous()?(fleetTypes||[]).reduce((s,f)=>s+f.count,0):Number($('vehicles').value);};
function renderDepotFleet(){
 const root=$('depotFleet');root.replaceChildren();if(!multiEnabled())return;ensureDepotCounts();
 for(const i of depotIds()){
  const p=pts[i],card=document.createElement('div');card.className='fleet-type';
  const head=document.createElement('strong');head.textContent=p.id+(p.name?' · '+p.name:'');card.append(head);
  const fields=document.createElement('div');fields.className='field-grid';
  mdTypes().forEach((f,t)=>{const label=document.createElement('label');label.textContent=f.name;const inp=document.createElement('input');inp.type='number';inp.min='0';inp.max='60';inp.step='1';inp.value=heterogeneous()?p.counts[t]:p.vehicleCount;inp.setAttribute('aria-label',p.id+' '+f.name+' availability');inp.onchange=()=>{const val=inp.value===''?NaN:Number(inp.value);if(heterogeneous())p.counts[t]=val;else p.vehicleCount=val;clearResult();updateInfo();};label.append(inp);fields.append(label);});
  card.append(fields);root.append(card);
 }
}
function updateMultiUI(){
 const on=multiEnabled();$('depotMode').textContent=on?'Set primary depot':'Set depot';$('multiControls').hidden=!on;$('depotFleetControls').hidden=!on;$('addDepot').hidden=!on;$('homogeneousQuantity').hidden=on;$('addressAddDepot').disabled=!on;$('addressAddDepot').hidden=!on;$('stopsTitle').textContent=on?'Depots & customers':'Customers';$('multiExtension').classList.toggle('active',on);$('multiExtension').innerHTML=on?'<span class="check">✓</span> Multiple depots <span>Enabled</span>':'<span class="lock">○</span> Multiple depots <span>Optional</span>';
}
function defaultFleet(){
 const q=Number($('capacity').value)||20,k=Number($('vehicles').value)||3;
 return [{name:'Van',capacity:Math.max(1,Math.round(q*.75)),count:Math.max(1,Math.ceil(k/2)),fixed:40,rate:.65},{name:'Box truck',capacity:Math.max(1,Math.round(q*1.5)),count:Math.max(1,Math.floor(k/2)),fixed:80,rate:1.1}];
}
function updateFleetUI(){
 const on=heterogeneous();updateMultiUI();
 $('homogeneousControls').hidden=on;$('fleetControls').hidden=!on;
 $('objective').hidden=on;$('objectiveLabel').hidden=on;
 $('fleetExtension').classList.toggle('active',on);$('fleetExtension').innerHTML=on?'<span class="check">✓</span> Heterogeneous fleet <span>Enabled</span>':'<span class="lock">○</span> Heterogeneous fleet <span>Optional</span>';
 $('fleetSummary').hidden=!on;$('depotUsage').hidden=!multiEnabled();
 if(on){$('metricCostLabel').textContent='Total operating cost';$('metricCostUnit').textContent='USD · fixed + distance cost';}
}
function renderFleetTypes(){
 const root=$('fleetTypes');root.replaceChildren();
 if(!fleetTypes){renderDepotFleet();return;}
 fleetTypes.forEach((f,i)=>{
   const card=document.createElement('div');card.className='fleet-type';
   const heading=document.createElement('div');heading.className='fleet-type-head';
   const name=document.createElement('input');name.type='text';name.value=f.name;name.maxLength=60;name.setAttribute('aria-label','Vehicle type '+(i+1)+' name');name.onchange=()=>{f.name=name.value.trim();renderDepotFleet();clearResult();updateInfo();renderCustomers();};heading.append(name);
   const del=document.createElement('button');del.type='button';del.className='fleet-remove';del.textContent='×';del.setAttribute('aria-label','Remove vehicle type '+(i+1));del.disabled=fleetTypes.length<2;del.onclick=()=>{fleetTypes.splice(i,1);for(const p of pts){p.counts?.splice(i,1);p.blockedTypes=(p.blockedTypes||[]).filter(j=>j!==i).map(j=>j>i?j-1:j);}renderFleetTypes();clearResult();updateInfo();renderCustomers();};heading.append(del);card.append(heading);
   const fields=document.createElement('div');fields.className='field-grid';
   for(const [key,label,step,min] of [['capacity','Capacity','1','0.01'],['count','Available','1','1'],['fixed','Fixed cost ($)','0.01','0'],['rate',road()?'Cost / mile ($)':'Cost / unit ($)','0.01','0']]){
     if(multiEnabled()&&key==='count')continue;const wrap=document.createElement('label');wrap.textContent=label;
     const input=document.createElement('input');input.type='number';input.min=min;input.step=step;input.value=f[key];input.setAttribute('aria-label','Vehicle type '+(i+1)+' '+label);
     input.onchange=()=>{f[key]=input.value===''?NaN:Number(input.value);clearResult();updateInfo();};wrap.append(input);fields.append(wrap);
   }
   card.append(fields);root.append(card);
 });
 $('addFleetType').disabled=fleetTypes.length>=12;renderDepotFleet();
}
function verifyResult(routes,types,c,timing,depots){
 return c.multi?validateMD(routes,types,depots,pts,c.multi,costMatrix(),timing,c.access):c.fleet?validateFleet(routes,types,pts,c.fleet,costMatrix(),timing,c.access):validate(routes,pts,c.capacity,c.vehicles,costMatrix(),timing);
}
const WICHITA_WINDOWS=[[480,1020,0],[480,525,10],[600,720,10],[600,720,10],[540,660,10],[540,630,10],[480,555,10],[540,630,10],[480,555,10]];
function ensureWindows(){
 pts.forEach((p,i)=>{if(p.early===undefined)p.early=480;if(p.late===undefined)p.late=1020;if(p.service===undefined)p.service=isDepot(i)?0:10;});
}
function minuteText(m,seconds=false){
 if(!Number.isFinite(m))return '—';const v=Math.max(0,Math.round(m*(seconds?60:1))),hr=Math.floor(v/(seconds?3600:60)),min=Math.floor(v/(seconds?60:1))%60,sec=seconds?v%60:0;
 return String(hr).padStart(2,'0')+':'+String(min).padStart(2,'0')+(seconds?':'+String(sec).padStart(2,'0'):'');
}
function parseMinute(v){const m=/^(\d{1,2}):(\d{2})$/.exec(v||'');if(!m)return NaN;const h=Number(m[1]),n=Number(m[2]);return h<=23&&n<=59?h*60+n:NaN;}
function timeData(){
 if(!timed())return null;const factor=Number($('minutesPerUnit').value);
 const travel=road()?network?.duration||null:pts.map((a,i)=>pts.map((b,j)=>i===j?0:distance(a,b)*factor));
 return {travel,windows:pts.map(p=>({early:p.early,late:p.late,service:p.service}))};
}
function updateTimingUI(){
 const on=timed();$('timeControls').hidden=!on;$('syntheticSpeed').hidden=road();$('modelTag').textContent=siteEnabled()?(on?'SDVRPTW':'SDVRP'):heterogeneous()?(on?'HFVRPTW':'HFVRP'):(on?'VRPTW':'CVRP');
 $('problemTitle').textContent=siteEnabled()?(on?'Site-dependent routing with time windows':'Site-dependent fleet routing'):heterogeneous()?(on?'Heterogeneous fleet routing with time windows':'Heterogeneous fleet routing'):(on?'Vehicle routing with time windows':'Capacitated vehicle routing');
 $('servedSub').textContent=on?'time & capacity verified':'verified coverage';
 $('routeSubtitle').textContent=on?'Loads, service times and arrival schedules':'Stop sequences and vehicle loads';
 $('customersSubtitle').textContent=siteEnabled()?(on?'Locations, demand, service windows and vehicle permissions':'Locations, demand and vehicle permissions'):(on?'Edit locations, demand, windows and service':'Edit coordinates and demand');
 document.querySelector('.workspace').classList.toggle('tw-mode',on);
 document.querySelectorAll('th.time-col').forEach(el=>el.hidden=!on);
 $('windowExtension').classList.toggle('active',on);$('windowExtension').innerHTML=on?'<span class="check">✓</span> Time windows <span>Enabled</span>':'<span class="lock">○</span> Time windows <span>Optional</span>';
 if(multiEnabled()){$('modelTag').textContent='MD'+(siteEnabled()?'SD':heterogeneous()?'HF':'')+(on?'VRPTW':'VRP');$('problemTitle').textContent='Multi-depot '+(siteEnabled()?'site-dependent ':heterogeneous()?'heterogeneous fleet ':'')+'routing'+(on?' with time windows':'');}
 if(pts[0])$('depotHours').textContent=depotIds().map(i=>pts[i].id+': '+minuteText(pts[i].early)+'–'+minuteText(pts[i].late)).join(' · ');updateAccessUI();
}

const costMatrix=()=>road()?network?.[heterogeneous()?'distance':objective()]||null:null;
const units=()=>heterogeneous()?'USD':road()?(objective()==='distance'?'mi':'min'):'units';
const coordsKey=()=>JSON.stringify(pts.map(p=>[p.x,p.y]));
const pointValid=(x,y)=>!road()||(x>=-180&&x<=180&&y>=-85.05&&y<=85.05);
const precise=n=>Math.round(n*1e6)/1e6;
// Road distances are looked up when the solver runs, so other input problems
// are checked with placeholder travel times until then.
const needsRoads=()=>road()&&!network;
function problemError(){const c=config(),time=timeData();if(time&&needsRoads())time.travel=pts.map(()=>pts.map(()=>0));if(needsRoads()&&(pts.length<2||pts.length>25))return pts.length<2?'Click the map to add at least one customer.':'Live road lookups support up to 25 stops in total. Remove some stops or import a road matrix.';if(timed()&&!road()&&(!(Number($('minutesPerUnit').value)>0)||!Number.isFinite(Number($('minutesPerUnit').value))))return 'Set a positive travel time per distance unit.';return c.multi?mdInputError(pts,c.multi,costMatrix(),time,c.access):c.fleet?fleetInputError(pts,c.fleet,costMatrix(),time,c.access):inputError(pts,c.capacity,c.vehicles,costMatrix(),time);}
function invalidateNetwork(){cancelGeometry();networkEpoch++;network=null;fitPending=false;updateNetworkUI();}
function updateNetworkUI(){
 $('roadControls').hidden=!road();$('geoMap').hidden=!road();$('map').hidden=road();$('depotMode').hidden=!road();$('geoStatus').hidden=!road();
 $('randomize').textContent=road()?'Reset demo':'Regenerate';
 $('mapSubtitle').textContent=road()?'Road network · OpenStreetMap':'Cartesian coordinate map';
 $('colX').textContent=road()?'Lon':'X';$('colY').textContent=road()?'Lat':'Y';
 $('metricCostLabel').textContent=road()?(objective()==='distance'?'Total road distance':'Total driving time'):'Total distance';
 $('metricCostUnit').textContent=road()?(objective()==='distance'?'miles':'minutes'):'distance units';
 $('matrixLabel').textContent=network?'Road distances ready':fetching?'Looking up roads…':'Road distances';
 $('matrixInfo').textContent=network?network.provider+' · '+pts.length+' stops · '+(network.retrieved||'imported'):'Looked up automatically when you run.';
 $('buildMatrix').disabled=fetching;$('topSolve').disabled=fetching;$('exportMatrix').disabled=!network;updateTimingUI();updateFleetUI();
}
function routeLabel(r,i){return road()?fmt(routeDistance(r,pts,network.distance,home(i)),1)+' mi · '+fmt(routeDistance(r,pts,network.duration,home(i)),1)+' min':fmt(routeDistance(r,pts,null,home(i)),1)+' units';}
function setMode(){
 if(running)abortRun();networkEpoch++;network=null;placement=null;addMode=false;fitPending=true;selected=-1;
 $('instance').innerHTML=road()?'<option value="wichita">Wichita · 8 customers</option><option value="blank">Start empty plan</option><option value="custom">Custom locations</option>':'<option value="cluster">Clustered · 16 customers</option><option value="random">Random · 20 customers</option><option value="small">Small · 7 customers</option><option value="custom">Custom instance</option>';
 updateNetworkUI();setInstance(road()?'wichita':'cluster');setPlacement(null);renderFleetTypes();
}
function setPlacement(v){placement=v;addMode=v==='customer';$('addMode').textContent=v==='customer'?'Cancel add':'+ Add stop';$('depotMode').textContent=v==='depot'?'Cancel depot':multiEnabled()?'Set primary depot':'Set depot';$('addDepot').textContent=v==='addDepot'?'Cancel depot':'+ Depot';$('mapHint').textContent=v?'Click map to '+(v==='depot'?'set the depot':v==='addDepot'?'place a new depot':'place a customer'):'Click the map to add a customer. Drag a stop to move it.';$('map').style.cursor='crosshair';$('geoMap').classList.add('crosshair');}
function placeDepot(x,y,name){if(!pointValid(x,y))return;pts[0]={...pts[0],x:precise(x),y:precise(y),name:name||'Depot'};$('instance').value='custom';invalidateNetwork();selected=0;updateInstance();setPlacement(null);}

const coord=(v)=>Math.round(v*10)/10;
const methodName={sa:'Simulated annealing',mip:'Mixed-integer programming · HiGHS'};
const method=()=>document.querySelector('input[name=method]:checked').value;
const config=()=>({multi:multiConfig(),capacity:Number($('capacity').value),vehicles:fleetCount(),fleet:heterogeneous()?fleetTypes?.map((f,i)=>({...f,count:multiEnabled()?totalTypeCounts()[i]:f.count})):null,access:accessData(),seconds:Number($('seconds').value),seed:Number($('seed').value),method:method()});
const fmt=(n,d=1)=>n==null||!Number.isFinite(n)?'—':n.toLocaleString(undefined,{minimumFractionDigits:d,maximumFractionDigits:d});
function makeInstance(type,seed){
 let rng=seeded(seed),p=[{id:'Depot',x:50,y:50,demand:0}];
 if(type==='small'){p.push(...[[15,21,9],[32,25,6],[18,73,8],[45,80,7],[83,73,8],[81,20,6],[65,30,5]].map(([x,y,demand],i)=>({id:'C'+(i+1),x,y,demand})));return p;}
 const count=type==='random'?20:16,clusters=[[21,22],[78,24],[22,77],[78,76]];
 for(let i=0;i<count;i++){let x,y;if(type==='random'){x=8+rng()*84;y=8+rng()*84;}else{let [cx,cy]=clusters[i%4];x=cx+(rng()-.5)*21;y=cy+(rng()-.5)*20;}
 p.push({id:'C'+(i+1),x:coord(x),y:coord(y),demand:4+Math.floor(rng()*5)});}
 return p;
}
function clearResult(){cancelGeometry();if(running)abortRun();result=null;history=[];selectedRoute=-1;renderResults();}
function updateInstance({initial=false}={}){ensureWindows();if(multiEnabled())ensureDepotCounts();renderDepotFleet();updateTimingUI();clearResult();updateInfo();renderCustomers();drawMap();if(initial)run();}
function setInstance(type){if(type==='custom')return;setPlacement(null);if(road()){if(!demo)return;if(type==='blank'){networkEpoch++;network=null;pts=[{...demo.points[0]}];selected=0;fitPending=true;$('instance').value='custom';updateNetworkUI();updateInstance();return;}networkEpoch++;pts=demo.points.map((p,i)=>({...p,early:WICHITA_WINDOWS[i][0],late:WICHITA_WINDOWS[i][1],service:WICHITA_WINDOWS[i][2]}));network={distance:demo.distance,duration:demo.duration,provider:demo.provider+' (cached)',retrieved:demo.retrieved,geometries:{...demo.geometries},source:'demo'};$('capacity').value=20;$('vehicles').value=3;selected=-1;fitPending=true;updateNetworkUI();updateInstance();return;}pts=makeInstance(type,42+variation);$('capacity').value=type==='small'?20:35;$('vehicles').value=type==='small'?3:type==='random'?5:4;selected=-1;updateInstance();}
function updateInfo(){updateAccessUI();const c=config(),total=customerIds().reduce((a,i)=>a+pts[i].demand,0),fleet=fleetCapacity(),pct=fleet>0?100*total/fleet:Infinity;
 $('instanceInfo').textContent=(multiEnabled()?depotIds().length+' depots · ':'')+customerCount()+' customers · '+fmt(total,0)+' total demand';
 $('capacityPct').textContent=Number.isFinite(pct)?fmt(pct,0)+'%':'—';$('capacityBar').style.width=Math.min(100,pct)+'%';$('capacityBar').style.background=pct>100?'#cc5747':'#2b9b88';
 const err=problemError();if(err)status(err,'error');else if(!running&&!fetching&&!result)status(needsRoads()?'Stops changed. Road distances will be looked up when you run.':'Ready to optimize.','');
}
function status(s,type=''){$('status').textContent=s;$('status').className='status '+type;}
function elapsed(){return activeRun?(performance.now()-activeRun.started)/1000:0;}
function tick(){
 if(!activeRun)return;const t=elapsed(),budget=activeRun.config.seconds;
 $('runElapsed').textContent=fmt(t,1)+' s elapsed';$('runBudget').textContent=fmt(budget,0)+' s budget';
 $('runBar').style.width=Math.min(100,t/budget*100)+'%';$('runtime').textContent=fmt(t,1)+' s';
}
function toggleRunning(v){
 running=v;$('solve').disabled=v;$('topSolve').classList.toggle('top-stop',v);$('topSolve').textContent=v?'Stop & keep best':'Run optimization';$('stop').hidden=!v;
 $('runtimePreset').disabled=v;$('seconds').disabled=v;$('seed').disabled=v;
 $('solve').innerHTML=v?'<span>◌</span> Optimizing…':'Run optimization';
 $('runProgress').hidden=!v;
 if(clock!==null){clearInterval(clock);clock=null;}if(v){tick();clock=setInterval(tick,250);}
}
function finish(){if(worker){worker.terminate();worker=null;}toggleRunning(false);activeRun=null;}
function abortRun(){finish();status('Problem changed. Previous optimization discarded.');}
function cancel(){
 if(!running)return;
 const t=elapsed(),c=activeRun.config,inc=activeRun.incumbent;
 if(inc){result={...inc,method:c.method,status:'Stopped · feasible incumbent',runtime:t,verified:true};history.push({t,cost:inc.objective});}
 else result={method:c.method,status:'Stopped · no feasible solution yet',runtime:t,routes:null,verified:false};
 finish();renderResults();status(inc?'Stopped. Best verified solution retained.':'Stopped before a feasible solution was found.',inc?'good':'');autoRoadShapes();
}
async function run(){
 if(running||fetching)return;
 if(needsRoads()){const early=problemError();if(early){status(early,'error');return;}if(!await buildMatrix())return;}
 const c=config(),err=problemError();
 if(err){status(err,'error');return;}
 if(!Number.isSafeInteger(c.seconds)||c.seconds<1||!Number.isInteger(c.seed)||c.seed<0||c.seed>1000000000){status('Enter a positive whole number of seconds and an integer seed from 0 to 1,000,000,000.','error');return;}
 if(c.method==='mip'&&customerCount()>40){status('Limit MIP runs to 40 customers in this browser demo. SA supports up to 100.','error');return;}
 cancelGeometry();result=null;history=[];selectedRoute=-1;renderResults();
 activeRun={config:c,timing:timeData(),started:performance.now(),incumbent:null,lowerBound:null,nodes:null,iterations:null};
 toggleRunning(true);$('algorithmLabel').textContent=methodName[c.method];$('termination').textContent='Searching…';$('chartNote').textContent='Live incumbent history';status('Starting '+methodName[c.method]+'…');
 let w;try{w=new Worker(new URL('./solver-worker.mjs',import.meta.url),{type:'module'});worker=w;}catch(e){finish();status(e.message,'error');return;}
 const runState=activeRun;
 function updateIncumbent(m){
   if(Number.isFinite(m.lowerBound))runState.lowerBound=m.lowerBound;
   if(Number.isFinite(m.nodes))runState.nodes=m.nodes;
   if(Number.isFinite(m.iterations))runState.iterations=m.iterations;
   if(m.routes){
     // Use the active instance and independently verify once more on receipt.
     const v=verifyResult(m.routes,m.routeTypes,c,runState.timing,m.routeDepots);
     if(v.ok&&(!runState.incumbent||v.objective<runState.incumbent.objective-1e-7)){
       runState.incumbent={routes:m.routes,routeTypes:m.routeTypes,routeDepots:m.routeDepots,objective:v.objective,baseline:m.baseline??runState.incumbent?.baseline??null,status:'Searching…',runtime:m.t,verified:true};
       history.push({t:Number.isFinite(m.t)?m.t:elapsed(),cost:v.objective});
       result={...runState.incumbent,method:c.method,lowerBound:runState.lowerBound,gap:c.method==='mip'&&runState.lowerBound!==null?Math.max(0,(v.objective-runState.lowerBound)/Math.max(1e-9,Math.abs(v.objective))):null};
       renderResults();
     }
   }
   const inc=runState.incumbent;
   if(inc){inc.lowerBound=runState.lowerBound;inc.gap=c.method==='mip'&&runState.lowerBound!==null?Math.max(0,(inc.objective-runState.lowerBound)/Math.max(1e-9,Math.abs(inc.objective))):null;if(Number.isFinite(m.baseline))inc.baseline=m.baseline;
     result={...inc,method:c.method};$('bound').textContent=fmt(inc.lowerBound,2);$('metricGap').textContent=inc.gap==null?'—':fmt(inc.gap*100,2)+'%';$('baseline').textContent=fmt(inc.baseline,2);
     if(Number.isFinite(m.t)&&m.t>(history.at(-1)?.t??0)+.5){history.push({t:m.t,cost:inc.objective});drawChart();}
   }else if(runState.lowerBound!==null)$('bound').textContent=fmt(runState.lowerBound,2);
   const details=c.method==='sa'?(runState.iterations===null?'': ' · '+runState.iterations.toLocaleString()+' iterations'):(runState.nodes===null?'':' · '+runState.nodes.toLocaleString()+' nodes');
   status((m.phase||'Searching')+' · '+(inc?'best '+fmt(inc.objective,2)+' '+units():'awaiting feasible incumbent')+details);
   tick();
 }
 w.onmessage=e=>{
  if(worker!==w||activeRun!==runState)return;const m=e.data;
  if(m.type==='progress')updateIncumbent(m);
  else if(m.type==='error'){const inc=runState.incumbent,t=elapsed();result=inc?{...inc,method:c.method,runtime:t,status:'Interrupted · feasible incumbent retained'}:{method:c.method,runtime:t,routes:null,status:'Solver error'};finish();renderResults();status(m.message+(inc?' · last verified solution retained.':''),'error');autoRoadShapes();}
  else if(m.type==='result'){const v=m.result.routes?verifyResult(m.result.routes,m.result.routeTypes,c,runState.timing,m.result.routeDepots):null;if(v&&!v.ok){finish();status('Solver returned an invalid solution: '+v.error,'error');return;}result={...m.result,method:c.method};history=result.history||history;finish();status(result.routes?result.status+' · route feasibility verified.':result.status,result.routes?'good':'error');renderResults();autoRoadShapes();}
 };
 w.onerror=e=>{if(worker!==w||activeRun!==runState)return;const inc=runState.incumbent,t=elapsed();result=inc?{...inc,method:c.method,runtime:t,status:'Interrupted · feasible incumbent retained'}:{method:c.method,runtime:t,routes:null,status:'Solver error'};finish();renderResults();status('Solver worker error: '+(e.message||'Unable to load solver')+(inc?' · last verified solution retained.':''),'error');autoRoadShapes();};
 w.postMessage({...c,pts:pts.map(p=>({...p})),matrix:costMatrix(),timing:runState.timing});
}
$('runtimePreset').onchange=()=>{const v=$('runtimePreset').value;if(v!=='custom')$('seconds').value=v;else $('seconds').focus();};
$('seconds').oninput=()=>{const v=$('seconds').value;$('runtimePreset').value=['10','60','300','1800'].includes(v)?v:'custom';};
$('multiEnabled').onchange=()=>{
 if(!multiEnabled()&&depotIds().length>1){$('multiEnabled').checked=true;status('Remove extra depots before switching back to single-depot routing.','error');return;}
 if(multiEnabled()&&pts[0]){pts[0].vehicleCount=Number($('vehicles').value);if(fleetTypes)pts[0].counts=fleetTypes.map(f=>f.count);}
 else if(pts[0]){if(Number.isInteger(pts[0].vehicleCount)&&pts[0].vehicleCount>0)$('vehicles').value=pts[0].vehicleCount;if(fleetTypes&&pts[0].counts)fleetTypes.forEach((f,i)=>f.count=Math.max(1,pts[0].counts[i]||0));}
 updateNetworkUI();renderFleetTypes();updateInstance();
};
$('loadMultiDemo').onclick=()=>{
 if(!multiEnabled())return;
 if(road()){setInstance('wichita');const p=pts.at(-1);Object.assign(p,{id:'D2',name:'Northwest depot (demo)',depot:true,demand:0,early:480,late:1020,service:0,vehicleCount:1});pts[0].vehicleCount=2;}
 else{setInstance('small');pts.push({id:'D2',name:'East depot',depot:true,x:85,y:50,demand:0,vehicleCount:1,early:480,late:1020,service:0});pts[0].vehicleCount=2;}
 if(fleetTypes){pts[0].counts=fleetTypes.map(f=>Math.max(0,f.count-1));pts.at(-1).counts=fleetTypes.map(()=>1);}
 $('instance').value='custom';fitPending=true;updateInstance();
};
$('fleetEnabled').onchange=()=>{if(heterogeneous()&&!fleetTypes)fleetTypes=defaultFleet();if(!heterogeneous())$('siteEnabled').checked=false;updateNetworkUI();renderFleetTypes();clearResult();updateInfo();renderCustomers();};
$('siteEnabled').onchange=()=>{if($('siteEnabled').checked){$('fleetEnabled').checked=true;if(!fleetTypes)fleetTypes=defaultFleet();}updateNetworkUI();renderFleetTypes();clearResult();updateInfo();renderCustomers();};
$('editAccess').onclick=()=>document.querySelector('.customers-panel').scrollIntoView({behavior:'smooth',block:'start'});
$('resetAccess').onclick=()=>{for(const p of pts)p.blockedTypes=[];clearResult();updateInfo();renderCustomers();};
$('addFleetType').onclick=()=>{if(fleetTypes.length>=12)return;let n=1;while(fleetTypes.some(f=>f.name==='Vehicle type '+n))n++;fleetTypes.push({name:'Vehicle type '+n,capacity:20,count:1,fixed:50,rate:.8});if(multiEnabled())for(const i of depotIds()){pts[i].counts??=[];pts[i].counts.push(i===0?1:0);}renderFleetTypes();clearResult();updateInfo();renderCustomers();};
$('exportFleet').onclick=()=>{const err=fleetError(fleetTypes);if(err){status(err,'error');return;}download('routeopt-fleet.json',JSON.stringify({version:1,vehicleTypes:fleetTypes,distanceUnit:road()?'mi':'unit'},null,2),'application/json');};
$('importFleet').onclick=()=>$('fleetFile').click();
$('fleetFile').onchange=async()=>{try{const file=$('fleetFile').files[0];if(!file)return;const j=JSON.parse(await file.text());if(j.distanceUnit!==(road()?'mi':'unit'))throw Error('Fleet file distance unit must match the current distance mode.');const e=fleetError(j.vehicleTypes);if(e)throw Error(e);const next=j.vehicleTypes.map(f=>({name:f.name,capacity:f.capacity,count:f.count,fixed:f.fixed,rate:f.rate}));remapAccess(fleetTypes,next);for(const i of depotIds()){const p=pts[i],old=p.counts;p.counts=next.map(f=>{const j=fleetTypes?.findIndex(t=>t.name.trim().toLowerCase()===f.name.trim().toLowerCase())??-1;return j>=0&&old?old[j]:(i===0?f.count:0);});}fleetTypes=next;renderFleetTypes();clearResult();updateInfo();renderCustomers();}catch(e){status('Fleet import: '+e.message,'error');}finally{$('fleetFile').value='';}};
$('windowsEnabled').onchange=()=>{ensureWindows();updateTimingUI();clearResult();updateInfo();renderCustomers();};
$('minutesPerUnit').onchange=()=>{clearResult();updateInfo();};
$('editWindows').onclick=()=>document.querySelector('.customers-panel').scrollIntoView({behavior:'smooth',block:'start'});
const onChangeIds=['capacity','vehicles'];for(const id of onChangeIds)$(id).addEventListener('change',()=>{clearResult();updateInfo();drawMap();});
$('instance').onchange=()=>setInstance($('instance').value);
$('randomize').onclick=()=>{variation++;const t=road()?'wichita':$('instance').value==='custom'?'cluster':$('instance').value;$('instance').value=t;setInstance(t);};
$('solve').onclick=run;$('topSolve').onclick=()=>{if(running)cancel();else{run();if(!running&&!result)$('status').scrollIntoView({block:'nearest'});}};$('stop').onclick=cancel;
document.querySelectorAll('input[name=method]').forEach(v=>v.onchange=()=>{clearResult();updateInfo();});
$('mode').onchange=setMode;$('objective').onchange=()=>{clearResult();updateNetworkUI();updateInfo();};
function nextId(){let n=1;while(pts.some(p=>p.id==='C'+n))n++;return 'C'+n;}
function addPoint(x,y,name){if(customerCount()>=100){status('This demo supports up to 100 customers.','error');return;}if(!pointValid(x,y)){status('Coordinates outside map range.','error');return;}pts.push({id:nextId(),x:road()?precise(x):coord(x),y:road()?precise(y):coord(y),demand:5,...(name?{name}:{})});if(road())invalidateNetwork();$('instance').value='custom';selected=pts.length-1;const note=coverDemand();updateInstance();if(note)status(note,'good');}
function addDepot(x,y,name){
 if(!multiEnabled()||depotIds().length>=8){status('Enable multiple depots (maximum 8).','error');return;}
 if(!pointValid(x,y)){status('Invalid coordinates.','error');return;}
 let n=2;while(pts.some(p=>p.id==='D'+n))n++;
 pts.push({id:'D'+n,name:name||'',depot:true,x:road()?precise(x):coord(x),y:road()?precise(y):coord(y),demand:0,early:480,late:1020,service:0,vehicleCount:1,counts:fleetTypes?.map((_,t)=>t===0?1:0)});
 if(road())invalidateNetwork();$('instance').value='custom';selected=pts.length-1;updateInstance();selectCustomer(selected);
}
$('addDepot').onclick=()=>setPlacement(placement==='addDepot'?null:'addDepot');
$('addRow').onclick=()=>{setPlacement(null);selected=-1;renderCustomers();$('map').parentNode.scrollIntoView({behavior:'smooth',block:'center'});};
$('addMode').onclick=()=>setPlacement(placement==='customer'?null:'customer');
$('depotMode').onclick=()=>setPlacement(placement==='depot'?null:'depot');
$('resetView').onclick=()=>{selectedRoute=-1;selected=-1;fitPending=true;drawMap();renderRouteTable();renderCustomers();};
function selectCustomer(i){selected=i;drawMap();renderCustomers();}
function renderCustomers(){
 renderStopCard();
 const header=$('customerHeader');header.querySelectorAll('.access-col').forEach(el=>el.remove());
 if(siteEnabled())fleetTypes.forEach((f,i)=>{const th=document.createElement('th');th.scope='col';th.className='access-col';th.textContent=f.name||('Type '+(i+1));th.title='Customer access · '+th.textContent;header.insertBefore(th,header.lastElementChild);});
 const tbody=$('customers');tbody.replaceChildren();pts.forEach((p,i)=>{const tr=document.createElement('tr');tr.classList.toggle('depot-row',isDepot(i));if(i===selected)tr.classList.add('highlight');
 const label=document.createElement('td');label.textContent=p.id;label.style.fontWeight='700';if(p.name){const nm=document.createElement('span');nm.className='stop-name';nm.textContent=p.name;label.append(nm);}label.onclick=()=>selectCustomer(i);tr.append(label);
 for(const key of ['x','y','demand']){const td=document.createElement('td'),input=document.createElement('input');input.type='number';input.step=key==='demand'?'1':road()?'0.000001':'0.1';input.value=p[key];input.setAttribute('aria-label',p.id+' '+key);if(isDepot(i)&&key==='demand')input.disabled=true;
 input.onchange=()=>{const n=Number(input.value);if(input.value===''||!Number.isFinite(n)||(key==='demand'&&n<=0)||(key==='x'&&!pointValid(n,p.y))||(key==='y'&&!pointValid(p.x,n))){input.value=p[key];status('Enter a valid numeric value.','error');return;}if(n===p[key])return;p[key]=n;if(road()&&key!=='demand'){delete p.name;invalidateNetwork();}$('instance').value='custom';clearResult();updateInfo();drawMap();};td.append(input);tr.append(td);}
 if(timed())for(const key of ['early','late','service']){
  const cell=document.createElement('td'),input=document.createElement('input');
  input.type=key==='service'?'number':'time';input.step=key==='service'?'1':'60';
  if(key==='service'){input.min='0';input.max='1439';input.value=p.service;if(isDepot(i))input.disabled=true;}
  else input.value=minuteText(p[key]);
  input.setAttribute('aria-label',p.id+' '+({early:'window opens',late:isDepot(i)?'depot closes':'latest service start',service:'service duration minutes'}[key]));
  input.onchange=()=>{const n=key==='service'?(input.value===''?NaN:Number(input.value)):parseMinute(input.value);if(!Number.isFinite(n)||n<0||n>1439){input.value=key==='service'?p[key]:minuteText(p[key]);status('Enter a valid same-day time or nonnegative service duration.','error');return;}p[key]=n;$('instance').value='custom';clearResult();updateTimingUI();updateInfo();drawMap();};
  cell.append(input);tr.append(cell);
 }
 if(siteEnabled())fleetTypes.forEach((f,j)=>{
   const td=document.createElement('td');td.className='access-cell';
   const label=document.createElement('label');label.className='access-option';
   const box=document.createElement('input');box.type='checkbox';box.checked=isDepot(i)||!blocked(p,j);box.disabled=isDepot(i);box.setAttribute('aria-label',p.id+' allows '+(f.name||('vehicle type '+(j+1))));
   const state=document.createElement('span');state.className='access-checkmark';state.setAttribute('aria-hidden','true');state.textContent=box.checked?'✓':'–';
   label.title=box.checked?'Allowed':'Prohibited';
   box.onchange=()=>{const deny=new Set(p.blockedTypes||[]);if(box.checked)deny.delete(j);else deny.add(j);p.blockedTypes=[...deny];state.textContent=box.checked?'✓':'–';label.title=box.checked?'Allowed':'Prohibited';$('instance').value='custom';clearResult();updateInfo();};
   label.append(box,state);td.append(label);tr.append(td);
 });
 const td=document.createElement('td');if(i){const b=document.createElement('button');b.textContent='×';b.setAttribute('aria-label','Delete '+p.id);b.onclick=()=>removePoint(i);td.append(b);}tr.append(td);tbody.append(tr);});}
function canvasSetup(canvas){const rect=canvas.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);if(canvas.width!==Math.round(rect.width*dpr)||canvas.height!==Math.round(rect.height*dpr)){canvas.width=Math.round(rect.width*dpr);canvas.height=Math.round(rect.height*dpr);}const ctx=canvas.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);return {ctx,w:rect.width,h:rect.height};}
function drawMap(){if(road()){drawGeo();return;}const {ctx,w,h}=canvasSetup($('map'));if(w<10||h<10)return;ctx.clearRect(0,0,w,h);
 const minX=Math.min(0,...pts.map(p=>p.x)),maxX=Math.max(100,...pts.map(p=>p.x)),minY=Math.min(0,...pts.map(p=>p.y)),maxY=Math.max(100,...pts.map(p=>p.y));
 const pad=31,s=Math.min((w-2*pad)/(maxX-minX),(h-2*pad)/(maxY-minY)),ox=(w-(maxX-minX)*s)/2-minX*s,oy=(h+(maxY-minY)*s)/2+minY*s;
 transform={s,ox,oy};const xy=p=>[ox+p.x*s,oy-p.y*s];
 // A neutral Cartesian grid, not a geographic basemap.
 ctx.strokeStyle='#dfe9ed';ctx.lineWidth=1;ctx.font='10px system-ui';ctx.fillStyle='#94a7b1';
 const interval=Math.max(1,Math.pow(10,Math.floor(Math.log10(Math.max(maxX-minX,maxY-minY)/6))));
 for(let x=Math.ceil(minX/interval)*interval;x<=maxX+1e-6;x+=interval){const px=ox+x*s;ctx.beginPath();ctx.moveTo(px,12);ctx.lineTo(px,h-12);ctx.stroke();if(interval*s>23)ctx.fillText(fmt(x,0),px+3,13);}
 for(let y=Math.ceil(minY/interval)*interval;y<=maxY+1e-6;y+=interval){const py=oy-y*s;ctx.beginPath();ctx.moveTo(10,py);ctx.lineTo(w-10,py);ctx.stroke();}
 const routeBy=new Map();if(result?.routes)result.routes.forEach((r,i)=>{r.forEach(j=>routeBy.set(j,i));const seq=routeSeq(r,i);ctx.strokeStyle=colors[i%colors.length];ctx.globalAlpha=selectedRoute===-1||selectedRoute===i?.85:.15;ctx.lineWidth=selectedRoute===i?3.6:2.4;ctx.lineJoin='round';ctx.beginPath();seq.forEach((id,j)=>{const [x,y]=xy(pts[id]);j?ctx.lineTo(x,y):ctx.moveTo(x,y);});ctx.stroke();
 for(let j=1;j<seq.length;j++){const [x1,y1]=xy(pts[seq[j-1]]),[x2,y2]=xy(pts[seq[j]]),mx=(x1+x2)/2,my=(y1+y2)/2,a=Math.atan2(y2-y1,x2-x1);ctx.beginPath();ctx.moveTo(mx,my);ctx.lineTo(mx-6*Math.cos(a-.5),my-6*Math.sin(a-.5));ctx.moveTo(mx,my);ctx.lineTo(mx-6*Math.cos(a+.5),my-6*Math.sin(a+.5));ctx.stroke();}
 ctx.globalAlpha=1;});
 pts.forEach((p,i)=>{const [x,y]=xy(p);ctx.globalAlpha=(selectedRoute===-1||isDepot(i)||routeBy.get(i)===selectedRoute)?1:.3;
 if(isDepot(i)){ctx.fillStyle='#17394d';ctx.beginPath();ctx.moveTo(x,y-9);ctx.lineTo(x+9,y);ctx.lineTo(x,y+9);ctx.lineTo(x-9,y);ctx.closePath();ctx.fill();ctx.strokeStyle='white';ctx.lineWidth=1.8;ctx.stroke();}
 else{ctx.beginPath();ctx.arc(x,y,selected===i?7:5.5,0,Math.PI*2);ctx.fillStyle=routeBy.has(i)?colors[routeBy.get(i)%colors.length]:'#409a9a';ctx.fill();ctx.strokeStyle='#fff';ctx.lineWidth=1.8;ctx.stroke();if(selected===i){ctx.beginPath();ctx.arc(x,y,11,0,Math.PI*2);ctx.strokeStyle='#17394d';ctx.lineWidth=1;ctx.stroke();}}
 ctx.fillStyle='#304b5b';ctx.font=(isDepot(i)?'bold ':'')+'10px system-ui';ctx.fillText(p.id,x+9,y-7);ctx.globalAlpha=1;});
}
const canvasPoint=e=>{const rect=$('map').getBoundingClientRect(),{s,ox,oy}=transform,px=e.clientX-rect.left,py=e.clientY-rect.top;return {x:(px-ox)/s,y:(oy-py)/s,px,py};};
function canvasHit(px,py){let best=-1,dist=15;const {s,ox,oy}=transform;pts.forEach((p,i)=>{const d=Math.hypot(ox+p.x*s-px,oy-p.y*s-py);if(d<dist){best=i;dist=d;}});return best;}
let drag=null,dragEnded=0;
$('map').onpointerdown=e=>{if(!transform||placement)return;const q=canvasPoint(e),i=canvasHit(q.px,q.py);if(i>=0){drag={i,x:e.clientX,y:e.clientY,moved:false,from:[pts[i].x,pts[i].y]};$('map').setPointerCapture(e.pointerId);}};
$('map').onpointermove=e=>{if(!drag||(!drag.moved&&Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<4))return;if(!drag.moved){drag.moved=true;clearResult();}const q=canvasPoint(e);pts[drag.i].x=Math.min(100,Math.max(0,q.x));pts[drag.i].y=Math.min(100,Math.max(0,q.y));drawMap();};
$('map').onpointerup=()=>{if(!drag)return;const d=drag;drag=null;dragEnded=Date.now();if(d.moved)movePoint(d.i,pts[d.i].x,pts[d.i].y);else selectCustomer(d.i);};
$('map').onpointercancel=()=>{if(drag?.moved){[pts[drag.i].x,pts[drag.i].y]=drag.from;updateInstance();}drag=null;};
// Keep the page still while a stop is dragged on a touch screen.
$('map').addEventListener('touchstart',e=>{if(!transform||placement||e.touches.length!==1)return;const q=canvasPoint(e.touches[0]);if(canvasHit(q.px,q.py)>=0)e.preventDefault();},{passive:false});
$('map').onclick=e=>{if(!transform||Date.now()-dragEnded<60)return;const q=canvasPoint(e);mapClick(q.x,q.y);};
function mapClick(x,y){
 if(placement==='depot')placeDepot(x,y);
 else if(placement==='addDepot'){addDepot(x,y);setPlacement(null);}
 else{addPoint(x,y);setPlacement(null);}
}
function movePoint(i,x,y){
 if(!pointValid(x,y)){drawMap();return;}
 const p=pts[i];p.x=road()?precise(x):coord(x);p.y=road()?precise(y):coord(y);if(!isDepot(i))delete p.name;else if(p.name)p.name='Depot';
 if(road())invalidateNetwork();$('instance').value='custom';selected=i;updateInstance();
}
function removePoint(i){pts.splice(i,1);if(road())invalidateNetwork();selected=-1;$('instance').value='custom';updateInstance();}
// Small editor on the map for the selected stop.
function renderStopCard(){
 const card=$('stopCard'),p=pts[selected];card.hidden=!p;$('mapHint').hidden=!!p;if(!p)return;
 const depot=isDepot(selected);$('cardTitle').textContent=p.id+(p.name&&p.name!==p.id?' · '+p.name:'');
 $('cardDemandRow').hidden=depot;$('cardDemand').value=p.demand;$('cardRemove').hidden=selected===0;
}
$('cardDemand').onchange=()=>{const p=pts[selected],n=Number($('cardDemand').value);if(!p)return;if(!(n>0)||!Number.isFinite(n)){$('cardDemand').value=p.demand;status('Demand must be a positive number.','error');return;}p.demand=n;$('instance').value='custom';const note=coverDemand();updateInstance();if(note)status(note,'good');};
$('cardRemove').onclick=()=>{if(selected>0)removePoint(selected);};
$('cardDetails').onclick=()=>$('customers').children[selected]?.scrollIntoView({block:'center',behavior:'smooth'});
$('cardClose').onclick=()=>{selected=-1;drawMap();renderCustomers();};
// With one vehicle type and one depot, add vehicles when new demand no longer fits.
function coverDemand(){
 if(heterogeneous()||multiEnabled())return '';
 const cap=Number($('capacity').value),had=Number($('vehicles').value),total=customerIds().reduce((a,i)=>a+pts[i].demand,0);let k=had;
 if(!(cap>0)||pts.some(p=>p.demand>cap))return '';while(k<60&&total>cap*k+1e-7)k++;
 if(k===had)return '';$('vehicles').value=k;return 'Demand no longer fit, so max vehicles was raised to '+k+'.';
}
function drawChart(){const {ctx,w,h}=canvasSetup($('chart'));if(w<10||h<10)return;ctx.clearRect(0,0,w,h);const data=history.filter(p=>Number.isFinite(p.t)&&Number.isFinite(p.cost));if(data.length<1){ctx.fillStyle='#8396a2';ctx.font='12px system-ui';ctx.textAlign='center';ctx.fillText('No optimization history yet',w/2,h/2);ctx.textAlign='left';return;}
 const left=45,right=12,top=12,bottom=24,pw=w-left-right,ph=h-top-bottom,lo=data.reduce((v,p)=>Math.min(v,p.cost),Infinity),hi=data.reduce((v,p)=>Math.max(v,p.cost),-Infinity),range=Math.max((hi-lo)*1.2,hi*.025,1),low=lo-range*.1,high=low+range,xt=data.reduce((v,p)=>Math.max(v,p.t),.1),px=t=>left+t/xt*pw,py=c=>top+(high-c)/range*ph;
 ctx.font='10px system-ui';ctx.fillStyle='#7b8d99';ctx.strokeStyle='#e4eaee';for(let i=0;i<4;i++){let yy=top+i*ph/3;ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(w-right,yy);ctx.stroke();ctx.fillText(fmt(high-i*range/3,0),3,yy+3);}
 for(let i=0;i<3;i++){const x=left+i*pw/2;ctx.fillText(fmt(xt*i/2,1)+'s',x-8,h-8);}
 ctx.beginPath();ctx.moveTo(px(data[0].t),py(data[0].cost));for(let i=1;i<data.length;i++){ctx.lineTo(px(data[i].t),py(data[i-1].cost));ctx.lineTo(px(data[i].t),py(data[i].cost));}ctx.lineTo(px(xt),py(data.at(-1).cost));ctx.strokeStyle='#15877d';ctx.lineWidth=2.2;ctx.stroke();ctx.beginPath();ctx.arc(px(data.at(-1).t),py(data.at(-1).cost),4,0,2*Math.PI);ctx.fillStyle='#15877d';ctx.fill();
}
// Same schedule strip as the Traveling Salesman tool.
function scheduleStrip(schedule,timing,i){
 const hours=timing.windows[home(i)],from=hours.early,span=Math.max(1,hours.late-from),root=document.createElement('div');root.className='gantt';
 const bar=(track,cls,a,b)=>{a=Math.max(from,a);b=Math.min(hours.late,b);if(b<a)return;const el=document.createElement('i');el.className=cls;el.style.left=100*(a-from)/span+'%';el.style.width=100*(b-a)/span+'%';track.append(el);};
 for(const stop of schedule.stops.slice(1,-1)){
  const w=timing.windows[stop.id],line=document.createElement('div'),name=document.createElement('span'),track=document.createElement('div'),time=document.createElement('span');
  line.className='g-row';track.className='g-track';name.textContent=pts[stop.id].id;time.textContent=minuteText(stop.start)+(stop.wait>.5?' waited':'');
  bar(track,'g-win',w.early,w.late);if(stop.wait>.01)bar(track,'g-wait',stop.arrival,stop.start);bar(track,'g-serve',stop.start,stop.start+stop.service);
  line.append(name,track,time);root.append(line);
 }
 return root;
}
function appendSchedule(row,r,timing,i){
 if(!timing)return;const schedule=routeSchedule(r,timing,home(i));if(!schedule?.ok)return;
 const details=document.createElement('div');details.className='vehicle-schedule';
 const info=document.createElement('div');info.className='schedule-summary';info.textContent='Shift '+minuteText(schedule.departure)+'–'+minuteText(schedule.returnTime)+' · Driving '+fmt(schedule.drive,1)+' min · Waiting '+fmt(schedule.wait,1)+' min · Service '+fmt(schedule.service,0)+' min';details.append(info);
 details.append(scheduleStrip(schedule,timing,i));details.onclick=e=>e.stopPropagation();details.onkeydown=e=>e.stopPropagation();
 const times=document.createElement('details'),caption=document.createElement('summary');caption.textContent='Exact times';times.append(caption);
 const wrap=document.createElement('div');wrap.className='schedule-scroll';const table=document.createElement('table');table.className='schedule-table';table.innerHTML='<thead><tr><th>Stop</th><th>Time window</th><th>Arrival</th><th>Service start</th><th>Departure</th><th>Wait (min)</th></tr></thead>';
 const tbody=document.createElement('tbody');schedule.stops.forEach((stop,k)=>{
   const tr=document.createElement('tr'),p=pts[stop.id],w=timing.windows[stop.id],depot=isDepot(stop.id);
   const label=depot?(p.id+(k===0?' · depart':' · return')):p.id+(p.name?' · '+p.name:'');
   const cells=[label,minuteText(w.early)+'–'+minuteText(w.late),minuteText(stop.arrival,true),depot?'—':minuteText(stop.start,true),k===schedule.stops.length-1?'—':minuteText(stop.departure,true),fmt(stop.wait,1)];
   for(const [i,value] of cells.entries()){const td=document.createElement('td');td.textContent=value;if(i===5&&stop.wait>1e-6)td.className='wait-value';tr.append(td);}tbody.append(tr);
 });table.append(tbody);wrap.append(table);times.append(wrap);details.append(times);row.append(details);
}
function renderRouteTable(){const root=$('routeTable'),legend=$('routeLegend');root.replaceChildren();legend.replaceChildren();if(!result?.routes){root.className='route-table empty';root.textContent='Run optimization to generate a route plan.';$('routesCount').textContent='No routes';return;}root.className='route-table';$('routesCount').textContent=result.routes.length+' routes';const timing=timeData();result.routes.forEach((r,i)=>{
 const c=colors[i%colors.length],q=r.reduce((a,j)=>a+pts[j].demand,0),d=routeDistance(r,pts,costMatrix(),home(i)),f=heterogeneous()?fleetTypes[result.routeTypes[i]]:null,cap=f?.capacity??config().capacity,displayCost=f?money(mdCost(r,home(i),f,pts,costMatrix())):fmt(d,1)+' '+units();
 const chip=document.createElement('button');chip.className='route-chip'+(selectedRoute===i?' selected':'');chip.innerHTML='<span class="swatch" style="background:'+c+'"></span> Route '+(i+1)+' · '+displayCost;chip.onclick=()=>{selectedRoute=selectedRoute===i?-1:i;drawMap();renderRouteTable();};legend.append(chip);
 const row=document.createElement('div');row.className='route-row';row.style.setProperty('--route-color',c);row.tabIndex=0;row.setAttribute('role','button');row.setAttribute('aria-label','Highlight route '+(i+1));row.onclick=chip.onclick;row.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();chip.onclick();}};
 const top=document.createElement('div');top.className='route-top';top.innerHTML='<strong><span class="swatch" style="background:'+c+'"></span>Vehicle '+(i+1)+'</strong><small>'+routeLabel(r,i)+'</small>';if(multiEnabled())top.querySelector('strong').append(document.createTextNode(' · '+pts[home(i)].id));if(f){top.querySelector('strong').append(document.createTextNode(' · '+f.name));const costInfo=document.createElement('div');costInfo.className='route-cost-detail';costInfo.textContent=displayCost+' · '+money(f.fixed)+' fixed + '+money(d*f.rate)+' distance';row.append(top,costInfo);}else row.append(top);
 const seq=document.createElement('div');seq.className='route-seq';routeSeq(r,i).forEach((j,k)=>{if(k){const mark=document.createElement('span');mark.textContent='›';seq.append(mark);}const pill=document.createElement('span');pill.className='stop-pill'+(isDepot(j)?' depot-pill':'');pill.textContent=pts[j].id;seq.append(pill);});row.append(seq);
 const load=document.createElement('div');load.className='route-load';load.innerHTML='<span>Load '+fmt(q,0)+' / '+fmt(cap,0)+'</span><div class="meter"><div style="width:'+Math.min(100,100*q/cap)+'%"></div></div><span>'+fmt(100*q/cap,0)+'%</span>';row.append(load);appendSchedule(row,r,timing,i);root.append(row);});}
function renderResults(){const r=result,c=config();const usage=$('depotUsage');usage.replaceChildren();if(c.multi){c.multi.depots.forEach((d,k)=>{const span=document.createElement('span');const used=r?.routes?r.routeDepots?.filter(x=>x===d).length:0;span.textContent=pts[d].id+' · '+(r?.routes?used+' / ':'')+c.multi.counts[k].reduce((a,n)=>a+n,0)+(r?.routes?' vehicles used':' vehicles available');usage.append(span);});}$('metricDistance').textContent=c.fleet?money(r?.objective):fmt(r?.objective,1);
 if(c.fleet){const v=r?.routes?verifyResult(r.routes,r.routeTypes,c,timeData(),r.routeDepots):null;
  $('fleetFixed').textContent=money(v?.fixedCost);$('fleetVariable').textContent=money(v?.variableCost);$('fleetDistance').textContent=v?.ok?fmt(v.distance,1)+(road()?' mi':' units'):'—';
  const a=$('fleetAllocation');a.replaceChildren();if(v?.ok&&c.multi)c.multi.depots.forEach((d,k)=>c.fleet.forEach((f,t)=>{const item=document.createElement('span');item.textContent=pts[d].id+' · '+f.name+': '+v.usedByDepot[k][t]+' / '+c.multi.counts[k][t];a.append(item);}));else if(v?.ok)c.fleet.forEach((f,i)=>{const item=document.createElement('span');item.textContent=f.name+': '+v.used[i]+' / '+f.count;a.append(item);});else a.textContent='—';
 }$('metricVehicles').textContent=r?.routes?.length??'—';$('metricVehiclesSub').textContent='of '+c.vehicles+' available';$('metricServed').textContent=r?.routes?customerCount()+' / '+customerCount():'—';$('metricGap').textContent=r?.gap==null?'—':fmt(r.gap*100,2)+'%';$('metricGapSub').textContent=r?.method==='sa'?'Heuristic · no proof': 'MIP only';$('termination').textContent=r?.status||'—';$('runtime').textContent=r?.runtime!=null?fmt(r.runtime,2)+' s':'—';$('bound').textContent=fmt(r?.lowerBound,2);$('baseline').textContent=fmt(r?.baseline,2);$('algorithmLabel').textContent=r?methodName[r.method]:'Run a solver to display results';$('chartNote').textContent=running?'Live incumbent history':r?.method==='mip'?'MILP incumbent history':'Best found over time';$('verifiedBadge').textContent=r?.verified?(multiEnabled()?'Depot & route feasibility verified':siteEnabled()?'Access & fleet verified':heterogeneous()?'Fleet feasibility verified':timed()?'Time & capacity verified':'Feasibility verified'):running?'Searching…':r?'No feasible plan':'Not solved';$('verifiedBadge').className='badge '+(r?.verified?'good':r?'warn':'neutral');$('exportSolution').disabled=!r?.routes;renderRouteTable();drawMap();drawChart();}
function download(name,data,type='text/plain'){const url=URL.createObjectURL(new Blob([data],{type})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function csvEscape(v){return '"'+String(v).replaceAll('"','""')+'"';}
$('exportInstance').onclick=()=>{
 const extra=(multiEnabled()?',stop_type,depot_vehicle_counts':'')+(timed()?',window_start,window_end,service_minutes':'')+(siteEnabled()?',blocked_vehicle_types':'');
 download('routeopt-instance.csv',(road()?'id,lon,lat,demand,name':'id,x,y,demand,name')+extra+'\n'+pts.map((p,i)=>[csvEscape(p.id),p.x,p.y,p.demand,csvEscape(p.name||''),...(multiEnabled()?[isDepot(i)?'depot':'customer',csvEscape(JSON.stringify(isDepot(i)?Object.fromEntries(mdTypes().map((f,t)=>[f.name,heterogeneous()?p.counts[t]:p.vehicleCount])):{}) )]:[]),...(timed()?[minuteText(p.early),minuteText(p.late),p.service]:[]),...(siteEnabled()?[csvEscape(JSON.stringify(fleetTypes.filter((_,i)=>blocked(p,i)).map(f=>f.name)))]:[])].join(',')).join('\n'),'text/csv');
};
$('exportSolution').onclick=()=>{
 if(!result?.routes)return;const timing=timeData(),extra=timing?',window_start,window_end,service_minutes,arrival,service_start,departure,wait_minutes':'';
 const rows=result.routes.flatMap((r,i)=>{
   const f=heterogeneous()?fleetTypes[result.routeTypes[i]]:null;
   const schedule=timing?routeSchedule(r,timing,home(i)):null;
   return routeSeq(r,i).map((j,k)=>{
     const s=schedule?.stops[k],p=pts[j];
     return [i+1,k,csvEscape(p.id),...(multiEnabled()?[csvEscape(pts[home(i)].id)]:[]),p.x,p.y,p.demand,...(road()?[routeDistance(r,pts,network.distance,home(i)).toFixed(7),routeDistance(r,pts,network.duration,home(i)).toFixed(7)]:[routeDistance(r,pts,null,home(i)).toFixed(7)]),...(f?[csvEscape(f.name),f.capacity,f.fixed,f.rate,mdCost(r,home(i),f,pts,costMatrix()).toFixed(7)]:[]),...(s?[minuteText(p.early),minuteText(p.late),p.service,minuteText(s.arrival,true),!isDepot(j)?minuteText(s.start,true):'',k===r.length+1?'':minuteText(s.departure,true),s.wait.toFixed(6)]:[])].join(',');
   });
 });
 download('routeopt-solution.csv',(road()?'vehicle,sequence,stop'+(multiEnabled()?',home_depot':'')+',lon,lat,demand,route_miles,route_drive_minutes':'vehicle,sequence,stop'+(multiEnabled()?',home_depot':'')+',x,y,demand,route_distance')+(heterogeneous()?',vehicle_type,vehicle_capacity,vehicle_fixed_cost,cost_per_distance_unit,route_total_cost':'')+extra+'\n'+rows.join('\n'),'text/csv');
};
$('exportLP').onclick=async()=>{const early=problemError();if(!early&&needsRoads()&&!await buildMatrix())return;const c=config(),err=problemError();if(err){status(err,'error');return;}download(c.multi?'routeopt-mdvrp.lp':c.fleet?(siteEnabled()?(timed()?'routeopt-sdvrptw.lp':'routeopt-sdvrp.lp'):(timed()?'routeopt-hfvrptw.lp':'routeopt-hfvrp.lp')):(timed()?'routeopt-vrptw.lp':'routeopt-cvrp.lp'),c.multi?buildMDLP(pts,c.multi,costMatrix(),timeData(),c.access):c.fleet?buildFleetLP(pts,c.fleet,costMatrix(),timeData(),c.access):buildLP(pts,c.capacity,c.vehicles,costMatrix(),timeData()));};
$('importButton').onclick=()=>$('importFile').click();
function parseCSV(line){let cols=[],value='',quoted=false;for(let i=0;i<line.length;i++){const ch=line[i];if(ch==='"'){if(quoted&&line[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}else if(ch===','&&!quoted){cols.push(value.trim());value='';}else value+=ch;}cols.push(value.trim());return cols;}
$('importFile').onchange=async()=>{const file=$('importFile').files[0];if(!file)return;try{const lines=(await file.text()).trim().split(/\r?\n/).filter(x=>x.trim()),header=parseCSV(lines.shift()).map(x=>x.toLowerCase());const idx=k=>header.indexOf(k),xk=road()?'lon':'x',yk=road()?'lat':'y';const timeCols=['window_start','window_end','service_minutes'],haveTime=timeCols.every(k=>idx(k)>=0),haveAccess=idx('blocked_vehicle_types')>=0,haveMD=idx('stop_type')>=0;if(haveAccess&&(!fleetTypes||fleetError(fleetTypes)))throw Error('Configure or import the matching fleet before importing accessibility columns.');if(timeCols.some(k=>idx(k)>=0)&&!haveTime)throw new Error('Time-window CSV requires window_start,window_end,service_minutes together.');if(['id',xk,yk,'demand'].some(k=>idx(k)<0))throw new Error('CSV must have headers '+['id',xk,yk,'demand'].join(',')+'. First row is the depot with demand 0.');const p=lines.map((line,i)=>{const a=parseCSV(line);if([xk,yk,'demand'].some(k=>a[idx(k)]==null||a[idx(k)]===''))throw new Error('Missing numeric value in CSV.');let blockedTypes=[];
 if(haveAccess){const names=JSON.parse(a[idx('blocked_vehicle_types')]||'[]');if(!Array.isArray(names)||names.some(n=>typeof n!=='string'))throw Error('blocked_vehicle_types must be a JSON array of vehicle type names.');blockedTypes=names.map(n=>fleetTypes.findIndex(f=>f.name.trim().toLowerCase()===n.trim().toLowerCase()));if(blockedTypes.some(i=>i<0))throw Error('Unknown blocked vehicle type. Import the matching fleet first.');}
 const depot=haveMD?a[idx('stop_type')]==='depot':i===0;if(haveMD&&!['depot','customer'].includes(a[idx('stop_type')]))throw Error('stop_type must be depot or customer.');
 let vehicleCount,counts;if(haveMD&&depot&&idx('depot_vehicle_counts')>=0){const qty=JSON.parse(a[idx('depot_vehicle_counts')]||'{}');if(!qty||Array.isArray(qty)||typeof qty!=='object'||Object.values(qty).some(n=>!Number.isInteger(n)||n<0))throw Error('Invalid depot_vehicle_counts.');if(Object.keys(qty).length===1&&Object.hasOwn(qty,'Vehicle')&&!heterogeneous())vehicleCount=qty.Vehicle;else if(Object.keys(qty).length){if(!heterogeneous()||!fleetTypes||Object.keys(qty).some(n=>!fleetTypes.some(f=>f.name===n)))throw Error('Enable and configure the matching vehicle types before importing a multi-depot fleet.');counts=fleetTypes.map(f=>qty[f.name]??0);}}
 return {id:a[idx('id')],depot,vehicleCount,counts,blockedTypes:[...new Set(blockedTypes)],x:Number(a[idx(xk)]),y:Number(a[idx(yk)]),demand:Number(a[idx('demand')]),name:a[idx('name')]||'',...(haveTime?{early:parseMinute(a[idx('window_start')]),late:parseMinute(a[idx('window_end')]),service:a[idx('service_minutes')]===''||a[idx('service_minutes')]==null?NaN:Number(a[idx('service_minutes')])}:{})};});
 if(p.length<2||p.filter(q=>q.depot).length>8||(p.filter(q=>!q.depot).length<1||p.filter(q=>!q.depot).length>100)||!p[0].depot||p[0].demand!==0||new Set(p.map(x=>x.id)).size!==p.length||p.some((x,i)=>!x.id||!Number.isFinite(x.x)||!Number.isFinite(x.y)||!pointValid(x.x,x.y)||!Number.isFinite(x.demand)||(x.depot?x.demand!==0:x.demand<=0)))throw new Error('Use 1–100 unique customers, valid coordinates, positive demands and a first-row depot with demand 0.');if(haveTime&&p.some((q,i)=>!Number.isFinite(q.early)||!Number.isFinite(q.late)||q.early>q.late||!Number.isFinite(q.service)||q.service<0||q.service>1439||(q.depot&&q.service!==0)))throw new Error('Invalid time-window columns: use HH:MM, opening ≤ closing, and nonnegative service minutes (zero at depot).');if(haveAccess&&p.some(q=>q.depot&&q.blockedTypes.length))throw Error('All vehicle types must be permitted at the depot.');pts=p;$('multiEnabled').checked=haveMD||p.filter(q=>q.depot).length>1;if(haveTime)$('windowsEnabled').checked=true;if(haveAccess){$('fleetEnabled').checked=true;$('siteEnabled').checked=true;updateNetworkUI();renderFleetTypes();}if(road())invalidateNetwork();updateNetworkUI();renderFleetTypes();fitPending=true;selected=-1;$('instance').value='custom';updateInstance();status('Imported '+customerCount()+' customers. '+(road()?'Road distances will be looked up when you run.':''));}catch(e){status(e.message,'error');}finally{$('importFile').value='';}};
// Live matrix consent includes optional post-solve routing. Location edits invalidate consent.
const osrm='https://router.project-osrm.org';
let networkQueue=Promise.resolve(),lastOSRM=0;
function osrmRequest(path,signal){
 const task=networkQueue.catch(()=>{}).then(async()=>{
  signal?.throwIfAborted();
  await new Promise(r=>setTimeout(r,Math.max(0,1100-(Date.now()-lastOSRM))));
  signal?.throwIfAborted();
  lastOSRM=Date.now();
  const timeout=AbortSignal.timeout(30000),response=await fetch(osrm+path,{signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if(!response.ok)throw Error('Road service returned HTTP '+response.status);
  const j=await response.json();if(j.code!=='Ok')throw Error(j.message||'No route returned by the road service.');return j;
 });
 networkQueue=task;return task;
}
function cancelGeometry(){if(geometryJob){geometryJob.controller.abort();geometryJob=null;}geometryFailure=null;}
const currentSequences=()=>result?.routes?.map((r,i)=>routeSeq(r,i))||[];
const authorizedGeometry=()=>network&&(network.source==='demo'||network.source==='live'||network.geometryAuthorized);
function autoRoadShapes(){
 if(road()&&!running&&$('autoGeometry').checked&&authorizedGeometry())void fetchRoadShapes();
}
async function fetchRoadShapes({manual=false}={}){
 if(!road()||running||!result?.routes||!network||geometryJob)return;
 const sequences=currentSequences(),net=network;
 if(!missingRoadShapes(sequences,net.geometries).length)return;
 if(!authorizedGeometry()){
  if(!manual)return;
  if(!confirm('Allow the public OSRM demonstration service to receive the locations and optimized stop sequences of this imported matrix to draw road paths? Use public, non-sensitive locations only. Imported optimization costs will not change.'))return;
  net.geometryAuthorized=true;
 }
 const job={controller:new AbortController(),net,epoch:networkEpoch,solution:result};geometryJob=job;geometryFailure=null;updateGeometryInfo();
 try{
  await loadRoadShapes({sequences,points:pts.map(p=>({x:p.x,y:p.y})),geometries:net.geometries,request:osrmRequest,signal:job.controller.signal,onShape:()=>{
   if(geometryJob===job&&network===net&&networkEpoch===job.epoch&&result===job.solution&&road())drawGeo();
  }});
 }catch(e){
  if(geometryJob===job&&!job.controller.signal.aborted)geometryFailure=e.message||'Road service unavailable';
 }finally{if(geometryJob===job){geometryJob=null;updateGeometryInfo();}}
}

function drawGeoArrows(){
 if(!geo||!geoArrows||!road())return;
 geoArrows.clearLayers();
 const size=geo.getSize(),occupied=[];
 const stopPositions=pts.map(p=>geo.latLngToContainerPoint([p.y,p.x]));
 const close=(p,q,d)=>Math.hypot(p.x-q.x,p.y-q.y)<d;
 // Draw the selected route first so its directions take priority on shared roads.
 const paths=geoPaths.slice().sort((a,b)=>(b.i===selectedRoute)-(a.i===selectedRoute));
 for(const {i,latlngs} of paths){
   const active=selectedRoute===-1||selectedRoute===i,projected=latlngs.map(ll=>geo.latLngToContainerPoint(ll));
   const samples=routeArrowPositions(projected,size.x,size.y,{spacing:64,phase:24+(i%4)*9,padding:12});
   for(const p of samples){
     if(stopPositions.some(q=>close(p,q,18))||occupied.some(q=>close(p,q,19)))continue;
     occupied.push(p);
     const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
     svg.setAttribute('viewBox','0 0 20 20');svg.setAttribute('width','20');svg.setAttribute('height','20');svg.setAttribute('aria-hidden','true');
     svg.style.transform='rotate('+p.angle+'deg)';
     // White halo keeps the colored forward chevron legible over the basemap.
     for(const [stroke,width] of [['#ffffff',6],[colors[i%colors.length],3]]){
       const line=document.createElementNS('http://www.w3.org/2000/svg','path');
       line.setAttribute('d','M 5 4 L 13 10 L 5 16');line.setAttribute('fill','none');line.setAttribute('stroke',stroke);line.setAttribute('stroke-width',width);line.setAttribute('stroke-linecap','round');line.setAttribute('stroke-linejoin','round');svg.append(line);
     }
     const icon=L.divIcon({className:'route-direction-arrow',html:svg,iconSize:[20,20],iconAnchor:[10,10]});
     L.marker(geo.containerPointToLatLng([p.x,p.y]),{icon,interactive:false,keyboard:false,opacity:active?1:.16,zIndexOffset:active?-1800:-2500}).addTo(geoArrows);
   }
 }
}
function drawGeo(){
 if(!pts.length)return;
 if(!geo){
   geo=L.map('geoMap',{zoomControl:true,preferCanvas:true,scrollWheelZoom:false,doubleClickZoom:false}).setView([37.6872,-97.3375],12);
   const tiles=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> · Routes: <a href="https://project-osrm.org/">OSRM</a>'}).addTo(geo);
   tiles.on('tileerror',()=>{tileFailure=true;updateGeometryInfo();});
   geoLayers=L.layerGroup().addTo(geo);geoArrows=L.layerGroup().addTo(geo);
   geo.on('zoomend moveend resize',drawGeoArrows);
   geo.on('click',e=>{mapClick(e.latlng.lng,e.latlng.lat);});
 }
 geoLayers.clearLayers();geoArrows.clearLayers();geoPaths=[];
 const routeBy=new Map();
 if(result?.routes)result.routes.forEach((r,i)=>{r.forEach(j=>routeBy.set(j,i));const seq=routeSeq(r,i),g=network?.geometries?.[seq.join(',')],actual=validRoadShape(g);const latlngs=actual?g.coordinates.map(([x,y])=>[y,x]):seq.map(j=>[pts[j].y,pts[j].x]);geoPaths.push({i,latlngs});L.polyline(latlngs,{color:colors[i%colors.length],weight:selectedRoute===i?6:4,opacity:selectedRoute===-1||selectedRoute===i?.85:.15,dashArray:actual?null:'7 8'}).on('click',()=>{selectedRoute=selectedRoute===i?-1:i;drawGeo();renderRouteTable();}).addTo(geoLayers);});
 pts.forEach((p,i)=>{
   const c=isDepot(i)?'#17394d':routeBy.has(i)?colors[routeBy.get(i)%colors.length]:'#16877d';
   const div=document.createElement('div');div.textContent=isDepot(i)?(i===0?'D1':p.id):p.id;
   const size=isDepot(i)?29:23;const marker=L.marker([p.y,p.x],{draggable:true,icon:L.divIcon({className:'geo-pin'+(isDepot(i)?' depot':''),html:div,iconSize:[size,size],iconAnchor:[size/2,size/2]}),opacity:selectedRoute<0||isDepot(i)||routeBy.get(i)===selectedRoute?1:.35,zIndexOffset:i===selected?1000:0});
   marker.on('add',()=>{const el=marker.getElement();el.style.background=c;if(i===selected)el.style.outline='3px solid #17394d';});
   const label=document.createElement('span');label.textContent=p.id+(p.name?' · '+p.name:'')+(!isDepot(i)?' · Demand '+p.demand:'')+(timed()?' · '+minuteText(p.early)+'–'+minuteText(p.late)+(!isDepot(i)?' · '+p.service+' min service':''):'');
   marker.bindTooltip(label,{direction:'top',offset:[0,-12]});marker.on('click',()=>{if(placement==='depot')placeDepot(p.x,p.y);else if(placement==='addDepot'){addDepot(p.x,p.y);setPlacement(null);}else selectCustomer(i);});marker.on('dragend',()=>{const q=marker.getLatLng();movePoint(i,q.lng,q.lat);});marker.addTo(geoLayers);
 });
 if(fitPending){fitPending=false;geo.invalidateSize();geo.fitBounds(L.latLngBounds(pts.map(p=>[p.y,p.x])),{padding:[42,42],maxZoom:15});}
 drawGeoArrows();updateGeometryInfo();
}
function updateGeometryInfo(){
 const sequences=currentSequences(),missing=missingRoadShapes(sequences,network?.geometries).length,total=sequences.length,ready=total-missing;
 let message;
 if(!total)message='Road paths appear automatically after optimization.';
 else if(!missing)message='All '+total+' routes follow OSRM driving paths. Arrows show travel direction.';
 else if(geometryJob)message='Loading real driving paths… '+ready+' of '+total+' ready. Dashed lines are temporary previews.';
 else if(running)message='Searching… road paths load after optimization. '+missing+' dashed preview'+(missing===1?'':'s')+'.';
 else if(geometryFailure)message='Road geometry unavailable ('+geometryFailure+'). '+missing+' of '+total+' dashed previews remain; retry when available.';
 else if(!authorizedGeometry())message='Imported matrix has no road shapes. Allow OSRM to draw paths; costs remain from your imported matrix.';
 else if(!$('autoGeometry').checked)message=missing+' of '+total+' routes are dashed previews. Fetch paths to follow roads.';
 else message=ready+' of '+total+' road paths ready. Dashed lines are sequence previews.';
 if(total&&!missing&&network?.source==='imported')message+=' Imported matrix costs are unchanged.';
 $('geometryInfo').textContent=message+(tileFailure?' Basemap tiles may be unavailable.':'');
 $('geometryInfo').classList.toggle('geometry-loading',!!geometryJob);
 const btn=$('fetchGeometry');btn.textContent=geometryJob?'Loading…':geometryFailure?'Retry road paths':!authorizedGeometry()?'Allow road paths':'Fetch road paths';
 btn.hidden=!total||!missing;btn.disabled=!road()||running||!!geometryJob||!total||!missing;
}
// Returns true once road costs match the stops on screen.
async function buildMatrix(){
 if(!road()||fetching)return false;if(pts.length<2||pts.length>25){status('Live road matrices support 2–25 total stops. Import a matrix for larger instances.','error');return false;}
 if(pts.some(p=>!pointValid(p.x,p.y))){status('Check geographic coordinates.','error');return false;}
 const epoch=++networkEpoch,key=coordsKey();fetching=true;clearResult();network=null;updateNetworkUI();status('Looking up road distances…');
 try{const query=pts.map(p=>p.x+','+p.y).join(';'),j=await osrmRequest('/table/v1/driving/'+query+'?annotations=distance,duration&generate_hints=false');
   if(!road()||epoch!==networkEpoch||key!==coordsKey())return false;
   const cv=(rows,den)=>rows.map(r=>r.map(v=>v===null?null:v/den)),d=cv(j.distances,1609.344),t=cv(j.durations,60);
   const err=matrixError(d,pts.length)||matrixError(t,pts.length);if(err)throw Error(err);
   // Retain entered locations; the road engine snaps them to the routable network.
   network={distance:d,duration:t,provider:'OSRM · OpenStreetMap',retrieved:new Intl.DateTimeFormat('en-CA',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),geometries:{},source:'live'};
   status('Road distances ready.','good');return true;
 }catch(e){if(epoch===networkEpoch)status('Road distances are unavailable right now ('+e.message+'). Try again in a moment, or switch to the open plane.','error');return false;}finally{fetching=false;updateNetworkUI();drawMap();}
}
$('buildMatrix').onclick=()=>void buildMatrix();
$('fetchGeometry').onclick=()=>void fetchRoadShapes({manual:true});
$('autoGeometry').onchange=()=>{if($('autoGeometry').checked)autoRoadShapes();else cancelGeometry();updateGeometryInfo();};
$('exportMatrix').onclick=()=>{if(network)download('routeopt-road-matrix.json',JSON.stringify({version:1,coordinates:pts.map(p=>[p.x,p.y]),distance:network.distance,duration:network.duration,provider:network.provider,retrieved:network.retrieved,units:{distance:'mi',duration:'min'}},null,2),'application/json');};
$('importMatrix').onclick=()=>$('matrixFile').click();
$('matrixFile').onchange=async()=>{try{const f=$('matrixFile').files[0];if(!f)return;const epoch=networkEpoch,j=JSON.parse(await f.text());if(!road()||epoch!==networkEpoch)return;
 if(j.units?.distance!=='mi'||j.units?.duration!=='min'||JSON.stringify(j.coordinates)!==coordsKey())throw Error('Matrix must use miles and minutes and match the exact stop coordinates in order.');
 const err=matrixError(j.distance,pts.length)||matrixError(j.duration,pts.length);if(!j.distance||!j.duration||err)throw Error(err||'Both distance and duration matrices are required.');
 networkEpoch++;clearResult();network={distance:j.distance,duration:j.duration,provider:'Imported directed matrix',retrieved:j.retrieved||'imported',source:'imported',geometries:{}};updateNetworkUI();status('Imported road matrix ready. Path geometry is not included.','good');drawMap();
 }catch(e){status('Matrix import: '+e.message,'error');}finally{$('matrixFile').value='';}};
const addressCache=new Map();let lastSearch=0,searching=false;
$('searchAddress').onclick=async()=>{
 const q=$('addressSearch').value.trim();if(!q||searching)return;if(q.length>200){$('searchResults').textContent='Enter a place or address under 200 characters.';return;}
 const target=$('searchTarget').value,root=$('searchResults');root.textContent='Searching…';searching=true;$('searchAddress').disabled=true;
 try{let hits=addressCache.get(q.toLowerCase());if(!hits){if(!confirm('Send this public address or place name to the Photon OpenStreetMap geocoding demo? Use occasional, non-sensitive searches only.')){root.textContent='Search cancelled.';return;}
 await new Promise(r=>setTimeout(r,Math.max(0,2500-(Date.now()-lastSearch))));lastSearch=Date.now();
 const response=await fetch(publicPlaceSearchUrl(q),{signal:AbortSignal.timeout(20000)});if(!response.ok)throw Error('Address service HTTP '+response.status);hits=parsePublicPlaces(await response.json());addressCache.set(q.toLowerCase(),hits);}
 root.replaceChildren();if(!hits.length)root.textContent='No matching places. Try another search or use the map.';
 for(const h of hits){const b=document.createElement('button');b.className='address-result';b.textContent=h.display_name;b.onclick=()=>{if(!road())return;const x=Number(h.lon),y=Number(h.lat);if(target==='depot')placeDepot(x,y,h.name||q);else if(target==='addDepot')addDepot(x,y,h.name||q);else addPoint(x,y,h.name||q);fitPending=true;drawMap();root.textContent='Location added.';};root.append(b);}
 }catch(e){root.textContent='Address lookup unavailable. Enter coordinates or click the map.';}finally{searching=false;$('searchAddress').disabled=false;}
};
$('modelInfo').onclick=$('quickGuide').onclick=()=>$('infoDialog').showModal();$('closeDialog').onclick=()=>$('infoDialog').close();
new ResizeObserver(()=>{if(geo&&road())geo.invalidateSize();drawMap();drawChart();}).observe($('map').parentNode);new ResizeObserver(drawChart).observe($('chart'));
try{const response=await fetch('wichita-demo.json');if(!response.ok)throw Error('Demo data unavailable');demo=await response.json();setMode();setTimeout(run,150);}catch(e){$('mode').value='euclidean';setMode();status('Road demo failed to load; academic mode is available.','error');}
