import {seeded} from '../routeopt/engine.mjs';
import {MAX_BOXES,MAX_TYPES,loadError,lowerBound,listedOrder,loadLength,loadVolume,fits} from './load-engine.mjs';
import {LoadView} from './load-view.mjs';

const $=id=>document.getElementById(id);
const COLORS=['#2f8f83','#e88741','#6967c8','#d24f70','#5d9a3a','#3076bc','#c39a1f','#805b9c','#4c7f91','#af613c'];
// Typical inside sizes in inches and pounds. Every number can be edited.
const SPACES={van53:['trailer',630,98.5,108,44000,true],box26:['truck',311,97,97,10000,true],c20:['container',231,91.7,92.5,62240,true],c40:['container',472.4,91.7,104.5,58050,true],pallet:['pallet',48,40,60,2500,false],custom:['vehicle',null,null,null,null,true]};
const EXAMPLE=[['Flooring pallet',48,40,42,1100,3,1,0,1],['Appliance',36,30,70,240,6,1,1,2],['Furniture crate',72,34,38,320,4,1,0,1],['Large carton',24,24,24,45,36,0,0,2],['Medium carton',24,18,18,32,40,0,0,3],['TV box',56,8,34,48,8,1,1,3],['Rug roll',96,14,14,60,5,0,0,1]];
const calm=matchMedia('(prefers-reduced-motion: reduce)');
let types=[],space={},noun='truck',metric=false,plan=null,at=0,step=0,worker=null,run=0,timer=0,wait=0,seed=1,base=null;

const color=i=>COLORS[i%COLORS.length],view=new LoadView($('scene'),color);
const num=(v,d=1)=>v.toLocaleString(undefined,{maximumFractionDigits:d});
const len=()=>metric?'cm':'in',wt=()=>metric?'kg':'lb',far=v=>metric?num(v/100,2)+' m':num(v/12)+' ft';
const many=(n,w)=>n+' '+w+(n===1?'':'s');
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
const byStop=()=>$('byStop').checked,count=()=>types.reduce((s,t)=>s+t.qty,0),load=()=>plan?.loads[at];
function say(text,bad=false){$('status').textContent=text;$('status').classList.toggle('bad',bad);}

/* ---------- data ---------- */
const toUnits=t=>metric?{...t,l:+(t.l*2.54).toFixed(1),w:+(t.w*2.54).toFixed(1),h:+(t.h*2.54).toFixed(1),weight:+(t.weight*.45359237).toFixed(1)}:t;
function loadSet(){
  const set=$('set').value;if(set==='own')return;
  if(set==='example')types=EXAMPLE.map(([name,l,w,h,weight,qty,u,n,stop])=>({name,l,w,h,weight,qty,upright:!!u,noStack:!!n,stop}));
  else if(set==='empty')types=[];
  else{const rng=seeded(seed*31),r=(a,b)=>Math.round(a+rng()*(b-a));types=Array.from({length:8},(_,i)=>({name:'Box '+String.fromCharCode(65+i),l:r(16,48),w:r(12,40),h:r(10,40),weight:r(10,90),qty:r(3,16),upright:rng()<.3,noStack:rng()<.15,stop:1+i%3}));}
  types=types.map(toUnits);$('shuffle').hidden=set!=='random';drawTable();plannow(3);
}
function setSpace(){
  const key=$('space').value,[n,l,w,h,max,rear]=SPACES[key];noun=n;
  if(l){space={l,w,h,max,rear};if(metric)for(const k of ['l','w','h'])space[k]=+(space[k]*2.54).toFixed(1);if(metric)space.max=Math.round(max*.45359237);}
  for(const [id,k] of [['sl','l'],['sw','w'],['sh','h'],['smax','max']])$(id).value=space[k];
}
function changed(own=true){if(own){$('set').value='own';$('shuffle').hidden=true;}clearTimeout(wait);wait=setTimeout(()=>plannow(1.5),350);}

/* ---------- planning ---------- */
function plannow(seconds=Number($('seconds').value)){
  clearTimeout(wait);worker?.terminate();worker=null;stopPlay();run++;$('go').textContent='Plan the load';
  if(!count()){plan=null;base=null;say('Add boxes below, or paste a list.');return draw();}
  const error=loadError(space,types);if(error){plan=null;draw();return say(error,true);}
  base=listedOrder(types,space,byStop());say('Planning…');$('go').textContent='Stop';at=0;
  worker=new Worker(new URL('./load-worker.mjs',import.meta.url),{type:'module'});
  worker.onmessage=({data})=>{
    if(data.run!==run)return;
    if(data.kind==='error'){finish();return say(data.message,true);}
    plan=data.plan;at=Math.min(at,Math.max(0,plan.loads.length-1));step=load()?.boxes.length??0;if(data.kind==='done')finish();draw();if(data.kind==='done')describe();
  };
  worker.onerror=()=>{finish();say('The planner could not start in this browser.',true);};
  worker.postMessage({types,space:{...space},seconds,byStop:byStop(),run});
}
function finish(){worker?.terminate();worker=null;$('go').textContent='Plan the load';}
const bound=()=>lowerBound(types.filter(t=>fits(t,space)),space);
function describe(){
  const n=plan.loads.length,left=plan.skipped.map(i=>types[i].name);
  const text=!n?'':n===bound()?'Fits in '+many(n,noun)+', the fewest possible.':'Best plan found: '+many(n,noun)+'. At least '+bound()+' would be needed in theory.';
  say((left.length?left.join(', ')+(left.length===1?' does':' do')+' not fit in this '+noun+'. ':'')+text,left.length>0);
}

/* ---------- drawing ---------- */
function draw(){
  const L=load();view.set(space,L?.boxes??[],space.rear);view.hot=-1;step=Math.min(step,L?.boxes.length??0);
  $('trucks').hidden=!plan||plan.loads.length<2;
  if(plan){$('truck').replaceChildren(...plan.loads.map((_,i)=>{const o=el('option','',noun[0].toUpperCase()+noun.slice(1)+' '+(i+1)+' of '+plan.loads.length);o.value=i;return o;}));$('truck').value=at;}
  drawNumbers();show();
}
function show(){
  const n=load()?.boxes.length??0;view.shown=step;view.draw();
  $('player').hidden=n<2;$('step').max=n;$('step').value=step;$('stepText').textContent='Box '+step+' of '+n;
  const b=load()?.boxes[view.hot>=0?view.hot:-1];
  if(b)$('info').textContent=boxText(b,view.hot);
  else $('info').textContent=n?(step<n&&step>0?boxText(load().boxes[step-1],step-1):'Drag to turn the load. Point at a box for details.'):'';
}
function boxText(b,i){return (i+1)+'. '+types[b.type].name+': '+num(b.l)+' × '+num(b.w)+' × '+num(b.h)+' '+len()+', '+num(types[b.type].weight)+' '+wt()+', '+far(b.x)+' from the front, '+(b.z>1e-6?num(b.z)+' '+len()+' up':'on the floor')+(byStop()?', stop '+b.stop:'');}
function drawNumbers(){
  const L=load(),n=plan?.loads.length??0,v=space.l*space.w*space.h;
  $('title').textContent=n?many(n,noun)+' needed':'No load yet';
  $('rTrucks').textContent=n||'–';$('rTrucksText').textContent=(n===1?noun:noun+'s')+' needed for '+many(plan?plan.loads.reduce((s,l)=>s+l.boxes.length,0):0,'box').replace('boxs','boxes');
  const fewer=n&&base?.length?base.length-n:0,shorter=n&&base?.length&&fewer===0?loadLength(base.at(-1))-loadLength(plan.loads.at(-1)):0;
  $('rSaved').textContent=!n?'–':fewer>0?fewer+' fewer':shorter>.5?far(shorter):'Same';
  $('rSavedText').textContent=fewer>0?(fewer===1?noun:noun+'s')+' than loading in the listed order':shorter>.5?'shorter load than the listed order':n?'as loading in the listed order':'';
  const pc=x=>Math.round(100*x)+'%',which=n>1?' in '+noun+' '+(at+1):'';
  $('rSpace').textContent=L?pc(loadVolume(L)/v):'–';$('rSpaceText').textContent='of space used'+which+(L?', '+far(loadLength(L))+' of '+far(space.l)+' length':'');
  $('rWeight').textContent=L?pc(L.weight/space.max):'–';$('rWeightText').textContent=L?'of weight limit'+which+', '+num(L.weight,0)+' '+wt():'of weight limit';
  const body=$('trucksTable');body.replaceChildren();
  plan?.loads.forEach((l,i)=>{const tr=el('tr'),by={};for(const b of l.boxes)by[b.type]=(by[b.type]??0)+1;for(const x of [noun[0].toUpperCase()+noun.slice(1)+' '+(i+1),Object.entries(by).map(([t,k])=>k+' '+types[t].name).join(', '),num(l.weight,0)+' '+wt(),pc(loadVolume(l)/v)])tr.append(el('td','',x));body.append(tr);});
  $('download').disabled=!n;
}
function drawTable(){
  for(const e of document.querySelectorAll('.len'))e.textContent=len();for(const e of document.querySelectorAll('.wt'))e.textContent=wt();
  for(const e of document.querySelectorAll('.stop'))e.hidden=!byStop();
  const body=$('boxes');body.replaceChildren();
  types.forEach((t,i)=>{
    const tr=el('tr'),cell=e=>{const td=el('td');td.append(e);tr.append(td);return td;};
    const field=(k,type,label,ok)=>{const x=el('input');x.type=type;x.value=t[k];if(type==='number'){x.min=0;x.step=k==='qty'||k==='stop'?1:'any';}else x.maxLength=40;x.setAttribute('aria-label',t.name+' '+label);x.onchange=()=>{const v=type==='number'?Number(x.value):x.value.trim();if(x.value===''||!ok(v)){x.value=t[k];return say('Check the '+label+' for '+t.name+'.',true);}t[k]=v;if(k==='name')drawTable();changed();};return x;};
    const name=el('div','box-name'),dot=el('i');dot.style.background=color(i);name.append(dot,field('name','text','name',v=>v!==''));cell(name);
    for(const [k,label] of [['l','length'],['w','width'],['h','height']])cell(field(k,'number',label,v=>v>0&&v<1e5));
    cell(field('weight','number','weight',v=>v>=0&&v<1e7));cell(field('qty','number','quantity',v=>Number.isInteger(v)&&v>=0&&count()-t.qty+v<=MAX_BOXES));
    for(const [k,label] of [['upright','keep upright'],['noStack','nothing on top']]){const x=el('input');x.type='checkbox';x.checked=t[k];x.setAttribute('aria-label',t.name+' '+label);x.onchange=()=>{t[k]=x.checked;changed();};cell(x).className='tick';}
    if(byStop())cell(field('stop','number','stop',v=>Number.isInteger(v)&&v>=1&&v<=99));
    const del=el('button','','Remove');del.type='button';del.setAttribute('aria-label','Remove '+t.name);del.onclick=()=>{types.splice(i,1);plan=null;drawTable();draw();changed();};cell(del);body.append(tr);
  });
  $('boxCount').textContent=count()+' boxes, '+num(types.reduce((s,t)=>s+t.qty*t.weight,0),0)+' '+wt()+' in total. Up to '+MAX_BOXES+' at a time.';$('add').disabled=types.length>=MAX_TYPES;
}

/* ---------- playback and view ---------- */
function stopPlay(){clearTimeout(timer);timer=0;$('play').textContent='Load box by box';}
function play(){
  stopPlay();const n=load()?.boxes.length??0;if(!n)return;if(step>=n)step=0;$('play').textContent='Pause';
  const pace=Math.max(45,Math.min(350,9000/n)),tick=()=>{step++;view.hot=-1;show();if(step>=n)return stopPlay();timer=setTimeout(tick,pace);};tick();
}
const VIEWS={v3d:[-32,24],vtop:[0,89.9],vside:[0,0.1],vrear:[-90,0.1]};
for(const id in VIEWS)$(id).onclick=()=>{[view.yaw,view.pitch]=VIEWS[id];show();};
let drag=null;const scene=$('scene');
scene.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,yaw:view.yaw,pitch:view.pitch};scene.setPointerCapture(e.pointerId);};
scene.onpointermove=e=>{
  if(drag){view.yaw=drag.yaw-(e.clientX-drag.x)*.45;view.pitch=Math.max(.1,Math.min(89.9,drag.pitch+(e.clientY-drag.y)*.35));view.hot=-1;return show();}
  const b=scene.getBoundingClientRect(),i=view.hit?view.at(e.clientX-b.left,e.clientY-b.top):-1;if(i!==view.hot){view.hot=i;show();}
};
scene.onpointerup=e=>{const d=drag;drag=null;if(d&&Math.hypot(e.clientX-d.x,e.clientY-d.y)<4){const b=scene.getBoundingClientRect();view.hot=view.at(e.clientX-b.left,e.clientY-b.top);show();}};
scene.onpointercancel=()=>drag=null;scene.onpointerleave=()=>{if(!drag&&view.hot>=0){view.hot=-1;show();}};
scene.onkeydown=e=>{const m={ArrowLeft:[8,0],ArrowRight:[-8,0],ArrowUp:[0,6],ArrowDown:[0,-6]}[e.key];if(m){e.preventDefault();view.yaw+=m[0];view.pitch=Math.max(.1,Math.min(89.9,view.pitch+m[1]));show();}};

/* ---------- events ---------- */
$('set').onchange=loadSet;$('shuffle').onclick=()=>{seed++;loadSet();};
$('space').onchange=()=>{setSpace();plannow(3);};
for(const [id,k] of [['sl','l'],['sw','w'],['sh','h'],['smax','max']])$(id).onchange=()=>{const v=Number($(id).value);if(!(v>0)||v>1e7){$(id).value=space[k];return say('Vehicle sizes and the weight limit must be above zero.',true);}space[k]=v;$('space').value='custom';changed(false);};
$('units').onchange=()=>{
  const to=$('units').value==='metric';if(to===metric)return;const a=to?2.54:1/2.54,b=to?.45359237:1/.45359237,r=(v,k)=>+(v*k).toFixed(1);metric=to;
  for(const t of types){t.l=r(t.l,a);t.w=r(t.w,a);t.h=r(t.h,a);t.weight=r(t.weight,b);}
  if($('space').value==='custom'){for(const k of ['l','w','h'])space[k]=r(space[k],a);space.max=r(space.max,b);}setSpace();drawTable();plannow(3);
};
$('byStop').onchange=()=>{drawTable();plannow(3);};
$('go').onclick=()=>{if(worker){finish();run++;if(plan){draw();say('Stopped. Showing the best plan so far.');}else say('Stopped.');}else plannow();};
$('truck').onchange=()=>{stopPlay();at=Number($('truck').value);step=load().boxes.length;draw();};
$('play').onclick=()=>timer?stopPlay():play();$('step').oninput=()=>{const v=Number($('step').value);stopPlay();step=v;show();};
$('add').onclick=()=>{const k=metric?2.54:1;types.push({name:'Box '+(types.length+1),l:Math.round(24*k),w:Math.round(18*k),h:Math.round(18*k),weight:metric?14:30,qty:1,upright:false,noStack:false,stop:1});drawTable();changed();$('boxes').lastElementChild.querySelector('input').select();};
$('usePaste').onclick=()=>{
  try{
    const list=[],yes=x=>/^(y|yes|true|1|x)$/i.test(x??'');
    $('paste').value.split(/\r?\n/).filter(l=>l.trim()).forEach((line,n)=>{
      const tab=line.includes('\t'),p=(tab?line.split('\t'):line.split(',')).map(x=>x.trim().replace(/^"|"$/g,'')),v=p.slice(1,6).map(x=>x===''?NaN:Number(tab?x.replace(/,(?=\d{3}\b)/g,''):x));
      if(v.length<5||v.some(x=>!Number.isFinite(x))){if(n===0)return;throw Error('Line '+(n+1)+' needs a name, length, width, height, weight and quantity.');}
      const stop=p[8]?Number(p[8]):1;if(!Number.isInteger(stop)||stop<1||stop>99)throw Error('Check the stop number on line '+(n+1)+'.');
      list.push({name:(p[0]||'Box '+(list.length+1)).slice(0,40),l:v[0],w:v[1],h:v[2],weight:v[3],qty:v[4],upright:yes(p[6]),noStack:yes(p[7]),stop});
    });
    if(!list.length)throw Error('Paste at least one box.');if(list.length>MAX_TYPES)throw Error('Up to '+MAX_TYPES+' kinds of box.');
    const error=loadError(space,list);if(error)throw Error(error);
    types=list;if(list.some(t=>t.stop>1))$('byStop').checked=true;plan=null;drawTable();draw();$('set').value='own';$('shuffle').hidden=true;plannow(3);$('pasteBox').open=false;$('pasteText').textContent='';
  }catch(e){$('pasteText').textContent=e.message;}
};
$('download').onclick=()=>{
  const q=v=>'"'+String(v).replaceAll('"','""').replace(/^([=+@-])/,"'$1")+'"',u=len(),r=v=>+v.toFixed(1);
  const rows=plan.loads.flatMap((l,i)=>l.boxes.map((b,k)=>[i+1,k+1,q(types[b.type].name),r(b.l),r(b.w),r(b.h),types[b.type].weight,r(b.x),r(b.y),r(b.z),...(byStop()?[b.stop]:[])].join(',')));
  const a=el('a');a.href=URL.createObjectURL(new Blob([[noun,'load_order','box','length_'+u,'width_'+u,'height_'+u,'weight_'+wt(),'from_front_'+u,'from_left_wall_'+u,'from_floor_'+u,...(byStop()?['stop']:[])].join(',')+'\n'+rows.join('\n')],{type:'text/csv'}));a.download='loading-plan.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
new ResizeObserver(()=>view.draw()).observe(scene);
setSpace();loadSet();
