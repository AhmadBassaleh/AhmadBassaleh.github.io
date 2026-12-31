import {seeded} from '../routeopt/engine.mjs';
import {MAX_ITEMS,MAX_WEIGHT,itemError,total,byRatio,greedy,table,traceback,dynamic,splitBound,branchBound} from './knapsack-engine.mjs';

const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
const NAMES={greedy:'Greedy',dp:'Dynamic programming',bnb:'Branch and bound'},RUN={greedy,dp:dynamic,bnb:branchBound};
const SHADES=['#dcebe5','#b5d6cb','#7fb5a5','#3f8474','#14493f'],BEST='#0a7a66',GREEDY='#b87a16';
const VAN=[['Laptops',5,95],['Coffee',4,52],['Books',9,88],['Bike',11,118],['Shoes',3,42],['Lamp',4,38],['Tools',8,97],['Printer',7,70],['Plants',6,45],['Toys',3,33],['Speakers',6,84],['Paper',10,64]];
const TRAP=[['Small box',6,66],['Crate A',10,100],['Crate B',10,100]];
const calm=matchMedia('(prefers-reduced-motion: reduce)');
let items=[],cap=0,capMax=1,seed=3,shown=[],mine=null,frames=[],at=-1,timer=0,solved={},curve=null,blocks=[],hover=null;

const money=v=>'$'+v.toLocaleString(undefined,{maximumFractionDigits:0});
const method=()=>document.querySelector('input[name=method]:checked').value;
const pct=v=>(v<.05?0:v).toLocaleString(undefined,{minimumFractionDigits:1,maximumFractionDigits:1})+'%';
const kg=v=>v+' kg';
function say(text,bad=false){$('status').textContent=text;$('status').classList.toggle('bad',bad);}
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
const node=(tag,attrs,text)=>{const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);if(text!=null)e.textContent=text;return e;};

/* ---------- data ---------- */
function loadSet(){
  const set=$('set').value;let list,start;
  if(set==='van'){list=VAN;start=23;}
  else if(set==='trap'){list=TRAP;start=20;}
  else{
    const n=Number(set),rng=seeded(seed);
    list=Array.from({length:n},(_,i)=>{const w=2+Math.floor(rng()*10);return ['Item '+(i+1),w,Math.max(5,Math.round(w*(6+rng()*9)))];});
    start=Math.round(list.reduce((s,t)=>s+t[1],0)*.4);
  }
  $('shuffle').hidden=set==='van'||set==='trap';
  items=list.map(([name,weight,value])=>({name,weight,value}));cap=start;changed(true);
}
// Call after any change to the items.
function changed(rebuild=false){
  stopPlay();mine=null;
  const error=itemError(items);if(error)say(error,true);
  const all=items.reduce((s,t)=>s+t.weight,0);
  capMax=Math.max(10,Math.min(all,Math.max(cap,Math.ceil(all*.7))));cap=Math.min(cap,capMax);
  $('cap').max=capMax;$('cap').value=cap;
  const best=table(items,capMax)[items.length];
  curve=Array.from({length:capMax+1},(_,c)=>({best:best[c],greedy:greedy(items,c).value}));
  buildBlocks();drawTable();resolve();
}
// Every method is fast enough to run on each slider move.
function resolve(){
  stopPlay();$('capText').textContent=kg(cap);$('cap').setAttribute('aria-valuetext',kg(cap));
  for(const m in RUN)solved[m]=RUN[m](items,cap);
  if(mine&&total(mine,items).weight>cap)mine=null;
  frames=[];at=-1;shown=solved[method()].chosen;
  describe();draw();
}
function describe(){
  const m=method(),r=solved[m],best=solved.dp.value;
  if(mine&&shown===mine){say('Your own packing. Press Solve to go back to '+NAMES[m].toLowerCase()+'.');return;}
  if(m==='greedy')say(r.value<best?'Greedy packs '+money(r.value)+'. The best possible is '+money(best)+'.':'Greedy happens to find the best packing here.');
  else say('Proven best: '+money(best)+' with '+r.weight+' of '+cap+' kg used.');
}
function toggle(i){
  stopPlay();const now=shown.includes(i)?shown.filter(j=>j!==i):[...shown,i],w=total(now,items).weight;
  if(w>cap){say(items[i].name+' does not fit: it would be '+(w-cap)+' kg too heavy. Take something out first.',true);return;}
  mine=shown=now;frames=[];at=-1;describe();draw();
}

/* ---------- steps ---------- */
function note(m,f){
  const t=f.at==null?null:items[f.at];
  if(m==='greedy')return f.kind==='take'?t.name+' fits: pack it':t.name+' is too heavy for the '+f.left+' kg left';
  if(m==='dp')return 'Best packing using the first '+f.row+(f.row===1?' item':' items')+': '+money(f.value);
  if(f.kind==='prune')return 'Cannot beat '+money(Math.max(0,f.best))+': drop this branch';
  if(f.kind==='best')return 'New best packing: '+money(f.best);
  return (f.kind==='take'?'Try packing ':'Try leaving out ')+t.name+' (at most '+money(Math.floor(f.bound+1e-9))+')';
}
function solve(){
  const error=itemError(items);if(error)return say(error,true);
  stopPlay();const m=method();let all=[];
  RUN[m](items,cap,f=>all.push({...f,note:note(m,f)}));
  // Long searches are thinned for playback; every improvement stays in.
  if(all.length>140){const every=all.length/110;let next=0;all=all.filter((f,k)=>{if(k>=next){next+=every;return true;}return f.kind==='best'||k===all.length-1;});}
  const r=solved[m];all.push({chosen:r.chosen,at:null,kind:'done',row:items.length,note:m==='greedy'?'Greedy packing':'Best packing'});
  frames=all;mine=null;describe();
  if(calm.matches){at=frames.length-1;show();}else play();
}
function show(){shown=frames[at].chosen;draw();}
function stopPlay(){clearTimeout(timer);timer=0;$('play').textContent='Replay';}
function play(){
  stopPlay();at=0;$('play').textContent='Pause';
  const pace=Math.max(70,Math.min(800,9000/frames.length)),tick=()=>{show();if(at>=frames.length-1)return stopPlay();timer=setTimeout(()=>{at++;tick();},pace);};
  tick();
}

/* ---------- shelf and van ---------- */
function shade(i){
  const r=items.map(t=>t.value/t.weight),lo=Math.min(...r),hi=Math.max(...r);
  return hi-lo<1e-9?2:Math.min(4,Math.floor(5*(r[i]-lo)/(hi-lo)));
}
function buildBlocks(){
  const yard=$('yard');for(const b of yard.querySelectorAll('.block,.slot'))b.remove();
  blocks=items.map((t,i)=>{
    const slot=el('div','slot'),b=el('button','block');b.type='button';
    b.append(el('b','',t.name),el('span','',kg(t.weight)+' · '+money(t.value)));
    const s=shade(i);b.style.background=SHADES[s];b.style.color=s>2?'#fff':'#14232c';b.onclick=()=>toggle(i);
    b.title=t.name+': '+kg(t.weight)+', '+money(t.value)+', '+(t.value/t.weight).toFixed(1)+' $ per kg';
    yard.append(slot,b);return {b,slot};
  });
}
function drawYard(){
  const yard=$('yard'),W=yard.clientWidth;if(!W)return;
  const gap=6,vanW=Math.round(Math.max(118,Math.min(260,W*.35))),shelfW=W-vanW-22,cols=Math.max(2,Math.floor(shelfW/128)),colW=(shelfW-gap*(cols-1))/cols;
  let k=Math.min(16,500/capMax);const heights=Array(cols).fill(0),home=[];
  items.forEach((t,i)=>{const c=heights.indexOf(Math.min(...heights)),h=Math.max(20,t.weight*k);home[i]={x:c*(colW+gap),y:heights[c],w:colW,h};heights[c]+=h+gap;});
  const vanH=cap*k,H=Math.max(420,capMax*k,...heights)+34;yard.style.height=H+'px';
  const van=$('van');van.style.cssText=`width:${vanW}px;height:${vanH+3}px;left:${W-vanW}px;top:${H-vanH-3}px`;
  let y=H-3;const f=frames[at],used=total(shown,items).weight;
  blocks.forEach(({b,slot},i)=>{
    const p=home[i];slot.style.cssText=`left:${p.x}px;top:${p.y+30}px;width:${p.w}px;height:${p.h}px`;
    if(!shown.includes(i))place(b,p.x,p.y+30,p.w,p.h,false);
    b.classList.toggle('now',f?.at===i);
  });
  for(const i of shown){const h=items[i].weight*k;y-=h;place(blocks[i].b,W-vanW+3,y,vanW-6,h-1,true);}
  $('free').textContent=cap-used>0?kg(cap-used)+' free':'';$('free').hidden=(cap-used)*k<18;
  $('vanText').textContent=used+' of '+kg(cap);$('vanText').style.cssText=`left:${W-vanW}px;width:${vanW}px;top:${Math.max(0,H-vanH-28)}px`;
}
function place(b,x,y,w,h,packed){
  b.style.left=x+'px';b.style.top=y+'px';b.style.width=w+'px';b.style.height=Math.max(3,h)+'px';
  b.classList.toggle('thin',h<17);b.classList.toggle('sliver',h<13);b.classList.toggle('tall',h>=40);b.setAttribute('aria-pressed',packed);
}

/* ---------- value for every capacity ---------- */
function drawCurve(){
  const svg=$('curve'),W=svg.clientWidth||700,H=240,L=52,R=14,T=14,B=30,X=c=>L+(W-L-R)*c/capMax,top=Math.max(1,...curve.map(p=>p.best));
  const raw=top/4,mag=10**Math.floor(Math.log10(raw)),step=[1,2,2.5,5,10].map(m=>m*mag).find(s=>s>=raw),hi=Math.ceil(top/step)*step,Y=v=>T+(H-T-B)*(1-v/hi);
  svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.replaceChildren();
  for(let v=0;v<=hi+1e-9;v+=step)svg.append(node('line',{x1:L,x2:W-R,y1:Y(v),y2:Y(v),stroke:'#e4e2d9'}),node('text',{x:L-8,y:Y(v)+4,'text-anchor':'end','font-size':12,fill:'#505e63'},money(v)));
  const every=[1,2,5,10,20,50].find(s=>capMax/s<=(W<500?5:10))??100;
  for(let c=0;c<=capMax;c+=every)svg.append(node('text',{x:X(c),y:H-9,'text-anchor':'middle','font-size':12,fill:'#505e63'},c));
  const line=key=>curve.map((p,c)=>(c?'H'+X(c)+'V':'M'+X(0)+' ')+Y(p[key])).join('');
  svg.append(node('path',{d:line('greedy'),fill:'none',stroke:GREEDY,'stroke-width':2,'stroke-dasharray':'5 3'}),node('path',{d:line('best'),fill:'none',stroke:BEST,'stroke-width':2.5}));
  const c=hover??cap,p=curve[c];
  svg.append(node('line',{x1:X(c),x2:X(c),y1:T,y2:H-B,stroke:'#14232c','stroke-width':1}),
    node('circle',{cx:X(c),cy:Y(p.greedy),r:4.5,fill:GREEDY,stroke:'#fffefa','stroke-width':2}),node('circle',{cx:X(c),cy:Y(p.best),r:5,fill:BEST,stroke:'#fffefa','stroke-width':2}));
  $('curveText').textContent='At '+kg(c)+': best '+money(p.best)+', greedy '+money(p.greedy);
}
const curveCap=e=>{const b=$('curve').getBoundingClientRect();return Math.max(0,Math.min(capMax,Math.round((e.clientX-b.left-52)/(b.width-66)*capMax)));};
$('curve').addEventListener('pointermove',e=>{hover=curveCap(e);drawCurve();});
$('curve').addEventListener('pointerleave',()=>{hover=null;drawCurve();});
$('curve').addEventListener('click',e=>{cap=curveCap(e);hover=null;$('cap').value=cap;resolve();});

/* ---------- dynamic programming table ---------- */
let grid=null;
function drawGrid(){
  const on=method()==='dp'&&!mine;$('gridBox').hidden=!on;if(!on)return;
  const canvas=$('grid'),n=items.length,upto=frames[at]?.row??n,best=table(items,cap),{path}=traceback(best,items,cap,upto);
  const left=84,cw=Math.max(9,Math.min(40,($('gridScroll').clientWidth-left-2)/(cap+1))),ch=22,W=left+cw*(cap+1)+1,H=24+ch*(n+1),d=Math.min(2,devicePixelRatio||1);
  canvas.style.width=W+'px';canvas.style.height=H+'px';canvas.width=W*d;canvas.height=H*d;
  const g=canvas.getContext('2d'),top=Math.max(1,best[n][cap]);g.scale(d,d);g.font='12px Inter,sans-serif';g.textBaseline='middle';
  const mix=v=>{const a=[238,243,238],b=[25,99,87];return 'rgb('+a.map((x,k)=>Math.round(x+(b[k]-x)*v)).join(',')+')';};
  const every=[1,2,5,10,20].find(s=>s*cw>=22)??20;g.fillStyle='#505e63';g.textAlign='center';for(let c=0;c<=cap;c+=every)g.fillText(c,left+cw*(c+.5),11);
  const on2=new Set(path.map(([k,c])=>k+','+c));
  for(let k=0;k<=n;k++){
    g.textAlign='left';g.fillStyle=k<=upto?'#14232c':'#a5aca8';g.fillText(k?(items[k-1].name.length>11?items[k-1].name.slice(0,10)+'…':items[k-1].name):'No items',0,24+ch*(k+.5));
    for(let c=0;c<=cap;c++){
      const x=left+cw*c,y=24+ch*k,v=best[k][c]/top;g.fillStyle=k<=upto?mix(v):'#f1efe7';g.fillRect(x+.5,y+.5,cw-1,ch-1);
      if(k<=upto&&cw>=27){g.fillStyle=v>.5?'#fff':'#14232c';g.textAlign='center';g.font='11px Inter,sans-serif';g.fillText(best[k][c],x+cw/2,y+ch/2);g.font='12px Inter,sans-serif';}
      if(on2.has(k+','+c)){g.strokeStyle='#b87a16';g.lineWidth=2.5;g.strokeRect(x+1.5,y+1.5,cw-3,ch-3);}
    }
  }
  grid={left,cw,ch,best,upto};$('gridText').textContent='Point at a cell to read it.';
}
$('grid').addEventListener('pointermove',e=>{
  if(!grid)return;const b=$('grid').getBoundingClientRect(),c=Math.floor((e.clientX-b.left-grid.left)/grid.cw),k=Math.floor((e.clientY-b.top-24)/grid.ch);
  if(c<0||c>cap||k<0||k>grid.upto)return;$('gridText').textContent=(k?'First '+k+(k===1?' item':' items'):'No items')+' with '+kg(c)+' of capacity: '+money(grid.best[k][c]);
});

/* ---------- numbers and table ---------- */
function drawNumbers(){
  const now=total(shown,items),best=solved.dp.value,gap=v=>best?pct(100*(best-v)/best):'0.0%';
  $('rValue').textContent=money(now.value);$('rWeight').textContent=now.weight+' / '+kg(cap);$('rGap').textContent=gap(now.value);$('rBound').textContent=money(splitBound(items,cap));
  const f=frames[at],m=method();
  $('title').textContent=f?.note??(mine?'Your packing':m==='greedy'?'Greedy packing':'Best packing');$('titleValue').textContent=money(now.value);
  $('player').hidden=frames.length<2;$('step').max=Math.max(0,frames.length-1);$('step').value=Math.max(0,at);$('stepText').textContent='Step '+(at+1)+' of '+frames.length;
  const body=$('compare');body.replaceChildren();
  const work={greedy:items.length+' items checked',dp:solved.dp.cells.toLocaleString()+' table cells',bnb:solved.bnb.nodes.toLocaleString()+' branches'};
  const rows=Object.keys(NAMES).map(m=>[NAMES[m],solved[m].value,work[m]]);if(mine)rows.push(['Your packing',total(mine,items).value,'–']);
  for(const [name,v,w] of rows){const tr=el('tr');for(const x of [name,money(v),gap(v),w])tr.append(el('td','',x));body.append(tr);}
  const list=$('curveRows');list.replaceChildren();curve.forEach((p,c)=>{const tr=el('tr');for(const x of [kg(c),money(p.best),money(p.greedy)])tr.append(el('td','',x));list.append(tr);});
}
function drawTable(){
  const body=$('items');body.replaceChildren();
  items.forEach((t,i)=>{
    const tr=el('tr'),field=(key,type,label)=>{
      const td=el('td'),input=el('input');input.type=type;input.value=t[key];input.setAttribute('aria-label',t.name+' '+label);if(type==='number'){input.min=key==='weight'?1:0;input.step=1;}else input.maxLength=24;
      input.onchange=()=>{
        const v=type==='number'?Number(input.value):input.value.trim();
        const ok=key==='name'?v!=='':input.value!==''&&(key==='weight'?Number.isInteger(v)&&v>=1&&v<=MAX_WEIGHT:v>=0&&v<=1e6);
        if(!ok){input.value=t[key];say(key==='weight'?'Weights must be whole numbers from 1 to '+MAX_WEIGHT+'.':'Enter a valid '+label+'.',true);return;}
        t[key]=v;changed();
      };td.append(input);tr.append(td);
    };
    field('name','text','name');field('weight','number','weight');field('value','number','value');
    const td=el('td'),b=el('button','','Remove');b.type='button';b.setAttribute('aria-label','Remove '+t.name);b.disabled=items.length<2;b.onclick=()=>{items.splice(i,1);changed();};td.append(b);tr.append(td);body.append(tr);
  });
  $('add').disabled=items.length>=MAX_ITEMS;$('itemCount').textContent=items.length+' items, '+kg(items.reduce((s,t)=>s+t.weight,0))+' in total';
}
function draw(){drawYard();drawNumbers();drawCurve();drawGrid();}

/* ---------- events ---------- */
$('set').onchange=()=>{loadSet();};
$('shuffle').onclick=()=>{seed++;loadSet();};
$('cap').oninput=()=>{cap=Number($('cap').value);resolve();};
for(const r of document.querySelectorAll('input[name=method]'))r.onchange=()=>{mine=null;resolve();};
$('solve').onclick=solve;
$('play').onclick=()=>timer?stopPlay():play();
$('step').oninput=()=>{const v=Number($('step').value);stopPlay();at=v;show();};
$('add').onclick=()=>{let n=items.length+1;while(items.some(t=>t.name==='Item '+n))n++;items.push({name:'Item '+n,weight:5,value:50});changed();};
let busy=0;addEventListener('resize',()=>{cancelAnimationFrame(busy);busy=requestAnimationFrame(draw);});
$('yard').classList.add('still');loadSet();requestAnimationFrame(()=>requestAnimationFrame(()=>$('yard').classList.remove('still')));
if(!calm.matches)setTimeout(()=>{if(!frames.length&&!mine)solve();},900);
