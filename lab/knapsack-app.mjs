import {seeded} from '../routeopt/engine.mjs';
import {MAX_ITEMS,validWeight,itemError,total,greedy,dynamic,branchBound} from './knapsack-engine.mjs?v=4';

const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
const NAMES={greedy:'Greedy',dp:'Dynamic programming',bnb:'Branch and bound'},RUN={greedy,dp:dynamic,bnb:branchBound};
const VAN=[['Laptops',5,95],['Coffee',4,52],['Books',9,88],['Bike',11,118],['Shoes',3,42],['Lamp',4,38],['Tools',8,97],['Printer',7,70],['Plants',6,45],['Toys',3,33],['Speakers',6,84],['Paper',10,64]];
const ENERGY=[['LED lighting',28000,9800],['Air leak repairs',6000,7200],['Motor drives (VFD)',24000,8100],['Heat recovery',45000,15200],['Boiler tune-up',4000,3100],['Pipe insulation',12000,4300],['Premium motors',18000,4700],['Smart thermostats',5000,2400],['New air compressor',38000,11900],['Rooftop HVAC',52000,9200],['Cool roof',30000,3600],['Power factor fix',15000,5600]];
// The limit is either money to spend or weight to carry. The math is the same.
const UNITS={money:{cap:'Budget ($)',w:'Cost ($)',v:'Yearly return ($)',key:'cost',limit:'budget',value:'return per year',used:'spent',file:'budget-plan.csv',head:'name,cost_usd,yearly_return_usd,chosen'},kg:{cap:'Capacity (kg)',w:'Weight (kg)',v:'Value ($)',key:'weight',limit:'capacity',value:'value carried',used:'loaded',file:'load-list.csv',head:'name,weight_kg,value_usd,chosen'}};
let unit='money';
const calm=matchMedia('(prefers-reduced-motion: reduce)');
let items=[],cap=0,seed=3,shown=[],mine=null,frames=[],at=-1,timer=0,solved={},blocks=[];

const money=v=>'$'+v.toLocaleString(undefined,{maximumFractionDigits:2});
const method=()=>document.querySelector('input[name=method]:checked').value;
const pct=v=>(v<.05?0:v).toLocaleString(undefined,{minimumFractionDigits:1,maximumFractionDigits:1})+'%';
const kg=v=>unit==='money'?money(v):v.toLocaleString(undefined,{maximumFractionDigits:2})+' kg';
function say(text,bad=false){$('status').textContent=text;$('status').classList.toggle('bad',bad);}
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
const node=(tag,attrs,text)=>{const e=document.createElementNS(NS,tag);for(const k in attrs)e.setAttribute(k,attrs[k]);if(text!=null)e.textContent=text;return e;};

/* ---------- data ---------- */
function loadSet(){
  const set=$('set').value;if(set==='own')return;
  if(set!=='empty')unit=set==='van'?'kg':'money';
  if(set==='energy'){items=ENERGY.map(([name,weight,value])=>({name,weight,value}));cap=100000;}
  else if(set==='van'){items=VAN.map(([name,weight,value])=>({name,weight,value}));cap=23;}
  else if(set==='empty')items=[];
  else{
    const n=Number(set),rng=seeded(seed);
    items=Array.from({length:n},(_,i)=>{const w=(2+Math.floor(rng()*50))*1000;return {name:'Option '+(i+1),weight:w,value:Math.round(w*(.12+rng()*.4)/100)*100};});
    cap=Math.round(items.reduce((s,t)=>s+t.weight,0)*.4/1000)*1000;
  }
  $('shuffle').hidden=!Number(set);changed();
}
const weightOfAll=()=>total(items.map((_,i)=>i),items).weight;
// Call after any change to the items.
function changed(own=false){
  mine=null;if(own){$('set').value='own';$('shuffle').hidden=true;}
  buildBlocks();resolve();drawTable();
}
// The answer updates on every edit and slider move.
function resolve(){
  stopPlay();$('capNumber').value=cap;
  const all=Math.ceil(weightOfAll());$('cap').max=Math.max(10,all,Math.ceil(cap));$('cap').value=cap;
  for(const m in RUN)solved[m]=RUN[m](items,cap);
  if(mine&&total(mine,items).weight>cap)mine=null;
  frames=[];at=-1;shown=answer(method()).chosen;
  describe();draw();
}
// Very large tables fall back to branch and bound.
const answer=m=>solved[m]??solved.bnb;
const exact=()=>solved.dp??solved.bnb;
function describe(){
  const m=method(),r=answer(m),best=exact();
  if(!items.length)return say('Add options below, or paste a list.');
  if(mine&&shown===mine)return say('Your own choice. Use the button above to go back.');
  if(r.chosen.length===items.length)return say('Everything fits, with '+kg(Math.round((cap-r.weight)*100)/100)+' to spare.');
  if(m==='greedy')return say(r.value<best.value-1e-9?'Quick estimate. '+(best.proven?'The best possible is ':'A better choice returns ')+money(best.value)+'.':'Quick estimate, and it matches the best choice found.');
  say((r.proven?'Best choice, proven optimal.':'Best choice found. The problem is too large to prove it here.')+(m==='dp'&&!solved.dp?' Solved with branch and bound because the table would be too large.':'')+(unit==='money'&&r.value>0?' It pays for itself in about '+(r.weight/r.value).toFixed(1)+' years.':''));
}
function toggle(i){
  stopPlay();const now=shown.includes(i)?shown.filter(j=>j!==i):[...shown,i],w=total(now,items).weight;
  if(w>cap){say(items[i].name+' does not fit: '+kg(Math.round((w-cap)*100)/100)+' over the '+UNITS[unit].limit+'.',true);return;}
  mine=shown=now;frames=[];at=-1;describe();draw();
}

/* ---------- steps ---------- */
function note(m,f){
  const t=f.at==null?null:items[f.at];
  if(m==='greedy')return f.kind==='take'?t.name+' fits: take it':t.name+' does not fit in the '+kg(f.left)+' left';
  if(m==='dp')return 'Best choice using the first '+f.row+(f.row===1?' option':' options')+': '+money(f.value);
  if(f.kind==='prune')return 'Cannot beat '+money(Math.max(0,f.best))+': drop this branch';
  if(f.kind==='best')return 'New best choice: '+money(f.best);
  return (f.kind==='take'?'Try taking ':'Try leaving out ')+t.name+' (at most '+money(Math.floor(f.bound+1e-9))+')';
}
function solve(){
  if(mine){mine=null;resolve();return;}
  if(!items.length)return;
  stopPlay();const m=method()==='dp'&&!solved.dp?'bnb':method();let all=[];
  RUN[m](items,cap,f=>{if(all.length<5000||f.kind==='best')all.push({...f,note:note(m,f)});});
  // Long searches are thinned for playback; every improvement stays in.
  if(all.length>140){const every=all.length/110;let next=0;all=all.filter((f,k)=>{if(k>=next){next+=every;return true;}return f.kind==='best'||k===all.length-1;});}
  const r=answer(m);all.push({chosen:r.chosen,at:null,kind:'done',row:items.length,note:m==='greedy'?'Quick estimate':'Best choice'});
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
function buildBlocks(){
  const yard=$('yard');for(const b of yard.querySelectorAll('.block,.slot'))b.remove();
  blocks=items.map((t,i)=>{
    const slot=el('div','slot'),b=el('button','block');b.type='button';
    b.append(el('b','',t.name),el('span','',kg(t.weight)+' · '+money(t.value)));
    b.onclick=()=>toggle(i);
    b.title=t.name+': '+kg(t.weight)+', '+money(t.value)+', '+(unit==='money'?'pays back in '+(t.value?(t.weight/t.value).toFixed(1)+' years':'never'):(t.value/t.weight).toFixed(1)+' $ per kg');
    yard.append(slot,b);return {b,slot};
  });
}
function drawYard(){
  const yard=$('yard'),W=yard.clientWidth;if(!W)return;
  const gap=6,vanW=Math.round(Math.max(118,Math.min(260,W*.35))),shelfW=W-vanW-22,cols=Math.max(2,Math.floor(shelfW/128)),colW=(shelfW-gap*(cols-1))/cols;
  const k=Math.min(16,480/Math.max(cap,1));const heights=Array(cols).fill(0),home=[];
  items.forEach((t,i)=>{const c=heights.indexOf(Math.min(...heights)),h=Math.min(110,Math.max(20,t.weight*k));home[i]={x:c*(colW+gap),y:heights[c],w:colW,h};heights[c]+=h+gap;});
  const vanH=cap*k,H=Math.max(300,vanH,...heights)+34;yard.style.height=H+'px';
  const van=$('van');van.style.cssText=`width:${vanW}px;height:${vanH+3}px;left:${W-vanW}px;top:${H-vanH-3}px`;
  let y=H-3;const f=frames[at],used=total(shown,items).weight;
  blocks.forEach(({b,slot},i)=>{
    const p=home[i];slot.style.cssText=`left:${p.x}px;top:${p.y+30}px;width:${p.w}px;height:${p.h}px`;
    if(!shown.includes(i))place(b,p.x,p.y+30,p.w,p.h,false);
    b.classList.toggle('now',f?.at===i);
  });
  for(const i of shown){const h=items[i].weight*k;y-=h;place(blocks[i].b,W-vanW+3,y,vanW-6,h-1,true);}
  $('free').textContent=cap-used>0?kg(Math.round((cap-used)*100)/100)+' free':'';$('free').hidden=(cap-used)*k<18;
  $('vanText').textContent=kg(used)+' of '+kg(cap);$('vanText').style.cssText=`left:${W-vanW}px;width:${vanW}px;top:${Math.max(0,H-vanH-28)}px`;
}
function place(b,x,y,w,h,packed){
  b.style.left=x+'px';b.style.top=y+'px';b.style.width=w+'px';b.style.height=Math.max(3,h)+'px';
  b.classList.toggle('thin',h<17);b.classList.toggle('sliver',h<13);b.classList.toggle('tall',h>=40);b.setAttribute('aria-pressed',packed);b.classList.toggle('in',packed);
}

/* ---------- numbers and table ---------- */
function drawNumbers(){
  const now=total(shown,items),best=exact().value,gap=v=>best?pct(100*(best-v)/best):'0.0%';
  $('rValue').textContent=money(now.value);$('rWeight').textContent=kg(now.weight);$('rWeightText').textContent=UNITS[unit].used+(cap>0?', '+Math.round(100*now.weight/cap)+'% of '+UNITS[unit].limit:'');$('rValueText').textContent=UNITS[unit].value;$('capLabel').textContent=UNITS[unit].cap;$('wHead').textContent=UNITS[unit].w;$('vHead').textContent=UNITS[unit].v;$('rGap').textContent=gap(now.value);$('rCount').textContent=shown.length+' / '+items.length;$('rGapText').textContent=exact().proven?'below the best possible':'below the best found';
  const f=frames[at],m=method();
  $('title').textContent=f?.note??(mine?'Your choice':m==='greedy'?'Quick estimate':'Best choice');$('titleValue').textContent=money(now.value);
  $('player').hidden=frames.length<2;$('step').max=Math.max(0,frames.length-1);$('step').value=Math.max(0,at);$('stepText').textContent='Step '+(at+1)+' of '+frames.length;
  $('solve').textContent=mine?'Back to the best choice':'Show the steps';
  for(const [i,td] of [...document.querySelectorAll('.packed')].entries())td.textContent=shown.includes(i)?'Yes':'–';
  const body=$('compare');body.replaceChildren();
  const work={greedy:items.length+' options checked',dp:solved.dp?solved.dp.cells.toLocaleString()+' table cells':'Table too large',bnb:solved.bnb.nodes.toLocaleString()+' branches'+(solved.bnb.proven?'':', stopped')};
  const rows=Object.keys(NAMES).map(m=>[NAMES[m],solved[m]?.value,work[m]]);if(mine)rows.push(['Your choice',total(mine,items).value,'–']);
  for(const [name,v,w] of rows){const tr=el('tr');for(const x of [name,v==null?'–':money(v),v==null?'–':gap(v),w])tr.append(el('td','',x));body.append(tr);}
}
function drawTable(){
  const body=$('items');body.replaceChildren();
  items.forEach((t,i)=>{
    const tr=el('tr'),field=(key,type,label)=>{
      const td=el('td'),input=el('input');input.type=type;input.value=t[key];input.setAttribute('aria-label',t.name+' '+label);if(type==='number'){input.min=0;input.step='any';}else input.maxLength=24;
      input.onchange=()=>{
        const v=type==='number'?Number(input.value):input.value.trim();
        const ok=key==='name'?v!=='':input.value!==''&&(key==='weight'?validWeight(v):v>=0&&v<=1e9);
        if(!ok){input.value=t[key];say(key==='weight'?'Each '+UNITS[unit].key+' must be above zero, with at most two decimals.':'Enter a valid '+label+'.',true);return;}
        t[key]=v;changed(true);
      };td.append(input);tr.append(td);
    };
    field('name','text','name');field('weight','number',UNITS[unit].key);field('value','number','value');
    const td=el('td'),b=el('button','','Remove');b.type='button';b.setAttribute('aria-label','Remove '+t.name);b.onclick=()=>{items.splice(i,1);changed(true);};td.append(b);tr.append(el('td','packed',shown.includes(i)?'Yes':'–'),td);body.append(tr);
  });
  $('add').disabled=items.length>=MAX_ITEMS;$('itemCount').textContent=items.length+' options, '+kg(weightOfAll())+' in total';
}
function draw(){drawYard();drawNumbers();}

/* ---------- events ---------- */
$('set').onchange=()=>{loadSet();};
$('shuffle').onclick=()=>{seed++;loadSet();};
$('cap').oninput=()=>{cap=Number($('cap').value);resolve();};
$('capNumber').onchange=()=>{const v=Number($('capNumber').value);if($('capNumber').value===''||v<0||(v>0&&!validWeight(v))){$('capNumber').value=cap;return say('The limit must be zero or more, with at most two decimals.',true);}cap=v;resolve();};
$('usePaste').onclick=()=>{
  try{
    const list=[];
    $('paste').value.split(/\r?\n/).forEach((line,n)=>{
      if(!line.trim())return;
      const tabs=line.includes('\t'),plain=x=>tabs?x?.replace(/,(?=\d{3}\b)/g,''):x,parts=(tabs?line.split('\t'):line.split(line.includes(';')?';':',')).map(x=>x.trim().replace(/^"|"$/g,''));
      const value=Number(plain(parts.pop())?.replace(/[$€£\s]/g,'')),weight=Number(plain(parts.pop())?.replace(/\s*(kg|lb)s?$/i,'').replace(/[$€£\s]/g,'')),name=parts.join(', ');
      if(!Number.isFinite(value)||!Number.isFinite(weight)){if(!list.length&&n===0)return;throw Error('Line '+(n+1)+' needs a name, a cost and a return.');}
      list.push({name:(name||'Option '+(list.length+1)).slice(0,40),weight,value});
    });
    if(!list.length)throw Error('Paste at least one line with a name, a cost and a return.');
    const error=itemError(list);if(error)throw Error(error);
    items=list;changed(true);$('pasteBox').open=false;$('pasteText').textContent='';
  }catch(e){$('pasteText').textContent=e.message;}
};
$('download').onclick=()=>{
  const q=v=>'"'+String(v).replaceAll('"','""').replace(/^([=+@-])/,"'$1")+'"';
  const csv=UNITS[unit].head+'\n'+items.map((t,i)=>[q(t.name),t.weight,t.value,shown.includes(i)?'yes':'no'].join(',')).join('\n');
  const a=el('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=UNITS[unit].file;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
for(const r of document.querySelectorAll('input[name=method]'))r.onchange=()=>{mine=null;resolve();};
$('solve').onclick=solve;
$('play').onclick=()=>timer?stopPlay():play();
$('step').oninput=()=>{const v=Number($('step').value);stopPlay();at=v;show();};
$('add').onclick=()=>{let n=items.length+1;while(items.some(t=>t.name==='Option '+n))n++;items.push({name:'Option '+n,...(unit==='money'?{weight:10000,value:3000}:{weight:5,value:50})});changed(true);const row=$('items').lastElementChild;row.querySelector('input').select();};
let busy=0;addEventListener('resize',()=>{cancelAnimationFrame(busy);busy=requestAnimationFrame(draw);});
$('yard').classList.add('still');loadSet();requestAnimationFrame(()=>requestAnimationFrame(()=>$('yard').classList.remove('still')));
