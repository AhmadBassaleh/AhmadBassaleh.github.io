import {seeded} from '../routeopt/engine.mjs';
import {MAX_PEOPLE,MAX_JOBS,assign,oneByOne,summary} from './assign-engine.mjs';

const $=id=>document.getElementById(id),NS='http://www.w3.org/2000/svg';
const COLORS=['#087f8c','#e88741','#6967c8','#d24f70','#258b62','#3076bc','#b78c15','#805b9c','#4c7f91','#af613c'];
const EXAMPLE=[[180,155,130,190,125,120,120,135,145],[215,185,140,205,null,145,140,140,155],[225,null,165,null,null,135,185,160,195],[null,185,175,255,160,185,200,210,220],[205,null,215,240,215,205,225,225,255]];
let people=[],jobs=[],value=[],locks=[],plan=[],base=[],picked=null,seed=1;

const goal=()=>$('goal').value,maximize=()=>goal()==='score';
const num=v=>v.toLocaleString(undefined,{maximumFractionDigits:2});
const show=v=>goal()==='cost'?'$'+num(v):goal()==='hours'?num(v)+' h':num(v);
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;};
function say(text,bad=false){$('status').textContent=text;$('status').classList.toggle('bad',bad);}
const jobsOf=p=>plan.map((q,j)=>q===p?j:-1).filter(j=>j>=0);

/* ---------- data ---------- */
function loadSet(){
  const set=$('set').value;if(set==='own')return;
  if(set==='example'){people=['Maria','James','Aisha','Tom','Wei'].map(name=>({name,max:2}));jobs=['Boiler repair','Pump service','HVAC tune-up','Motor swap','Panel upgrade','Leak test','Valve check','Compressor','Lighting'];value=EXAMPLE.map(r=>r.slice());}
  else if(set==='empty'){people=[{name:'Person 1',max:1}];jobs=['Job 1'];value=[[null]];}
  else{
    const [P,J]=set.split('x').map(Number),rng=seeded(seed*97+P),limit=Math.ceil(J/P);
    people=Array.from({length:P},(_,i)=>({name:'Person '+(i+1),max:limit}));jobs=Array.from({length:J},(_,j)=>'Job '+(j+1));
    const size=jobs.map(()=>40+rng()*160);value=people.map(()=>size.map(s=>rng()<.12?null:Math.round(s*(.7+rng()*.8))));
  }
  $('shuffle').hidden=!/^\d/.test(set);$('maxAll').value=people[0].max;changed();
}
function changed(own=false){
  locks=jobs.map((_,j)=>{const p=locks[j];return own&&p!=null&&p<people.length&&value[p][j]!==null?p:null;});
  picked=null;if(own){$('set').value='own';$('shuffle').hidden=true;}
  solve();drawTable();
}
// Fast enough to run after every edit.
function solve(){
  const limits=people.map(p=>p.max);
  plan=assign(value,limits,{maximize:maximize(),fixed:locks});base=oneByOne(value,limits,maximize());
  describe();draw();
}
function describe(){
  const s=summary(plan,value),open=jobs.length-s.covered,held=locks.filter(p=>p!=null).length;
  if(open)return say(open+(open===1?' job cannot':' jobs cannot')+' be covered. '+(people.reduce((n,p)=>n+p.max,0)<jobs.length?'Raise the job limits or add people.':'Not enough people can do '+(open===1?'it.':'them.')),true);
  say('Best plan, proven optimal'+(held?' with your '+held+(held===1?' fixed choice.':' fixed choices.'):'.'));
}

/* ---------- picture ---------- */
const board=$('board'),lines=$('lines');
let nodes={people:[],jobs:[]};
function build(){
  for(const b of board.querySelectorAll('.node'))b.remove();
  const make=(kind,name,i)=>{const b=el('button','node '+kind);b.type='button';b.append(el('b','',name),el('span'));b.onclick=()=>kind==='person'?pickPerson(i):pickJob(i);board.append(b);return b;};
  nodes={people:people.map((p,i)=>make('person',p.name,i)),jobs:jobs.map((n,j)=>make('job',n,j))};
}
function draw(){
  if(nodes.people.length!==people.length||nodes.jobs.length!==jobs.length||nodes.people.some((b,i)=>b.firstChild.textContent!==people[i].name)||nodes.jobs.some((b,j)=>b.firstChild.textContent!==jobs[j]))build();
  drawBoard();drawNumbers();
}
function drawBoard(){
  const W=board.clientWidth;if(!W)return;
  const w=Math.min(210,Math.round(W*.36)),h=42,row=50,top=26;
  // Jobs sit next to the person doing them, so the lines never tangle.
  const order=[...people.flatMap((_,p)=>jobsOf(p)),...jobs.map((_,j)=>j).filter(j=>plan[j]<0)],rows=Math.max(people.length,jobs.length),H=top+rows*row;
  const jobY=[],personY=[];order.forEach((j,k)=>jobY[j]=top+k*row);
  const gap=people.length?H-top>people.length*row?(H-top)/people.length:row:row;people.forEach((_,p)=>personY[p]=top+p*gap+(gap-row)/2);
  board.style.height=H+'px';lines.setAttribute('viewBox',`0 0 ${W} ${H}`);lines.replaceChildren();
  const color=p=>COLORS[p%COLORS.length],x1=w,x2=W-w,mid=(x1+x2)/2;
  const link=(p,j,attrs)=>{const a=personY[p]+h/2,b=jobY[j]+h/2,e=document.createElementNS(NS,'path');e.setAttribute('d',`M${x1} ${a}C${mid} ${a} ${mid} ${b} ${x2} ${b}`);e.setAttribute('fill','none');for(const k in attrs)e.setAttribute(k,attrs[k]);lines.append(e);};
  if(picked!=null)jobs.forEach((_,j)=>{if(value[picked][j]!==null&&plan[j]!==picked)link(picked,j,{stroke:'#9aa6a3','stroke-width':1.3,'stroke-dasharray':'4 4'});});
  plan.forEach((p,j)=>{if(p>=0)link(p,j,{stroke:color(p),'stroke-width':locks[j]!=null?5:3,opacity:picked==null||picked===p?.9:.15});});
  nodes.people.forEach((b,p)=>{
    const n=jobsOf(p).length;b.style.cssText=`left:0;top:${personY[p]}px;width:${w}px;height:${h}px;border-right:5px solid ${n?color(p):'#c9c6ba'}`;
    b.lastChild.textContent=n+' of '+people[p].max;b.classList.toggle('on',picked===p);b.classList.toggle('dim',picked!=null&&picked!==p);b.setAttribute('aria-pressed',picked===p);
  });
  nodes.jobs.forEach((b,j)=>{
    const p=plan[j],can=picked!=null&&value[picked][j]!==null;
    b.style.cssText=`left:${W-w}px;top:${jobY[j]}px;width:${w}px;height:${h}px;border-left:5px solid ${p>=0?color(p):'#b23a24'}`;
    b.lastChild.textContent=can?show(value[picked][j]):picked!=null?'Not able':p>=0?show(value[p][j])+(locks[j]!=null?' · fixed':''):'Not covered';
    b.classList.toggle('open',p<0);b.classList.toggle('dim',picked!=null&&!can);
    b.setAttribute('aria-label',jobs[j]+', '+(p>=0?people[p].name+', '+show(value[p][j]):'not covered')+(locks[j]!=null?', fixed':''));
  });
}
function pickPerson(p){
  picked=picked===p?null:p;drawBoard();
  if(picked==null)describe();else say('Click a job to give it to '+people[p].name+'. The rest of the plan adjusts.');
}
function pickJob(j){
  if(picked==null){
    if(locks[j]!=null){locks[j]=null;solve();drawTable();}
    else say(plan[j]>=0?people[plan[j]].name+' does '+jobs[j]+' for '+show(value[plan[j]][j])+'. To change it, click a person first.':jobs[j]+' is not covered.');
    return;
  }
  const p=picked;if(value[p][j]===null)return say(people[p].name+' cannot do '+jobs[j]+'.',true);
  if(locks.filter((q,k)=>q===p&&k!==j).length>=people[p].max)return say(people[p].name+' already has '+people[p].max+' fixed '+(people[p].max===1?'job.':'jobs.'),true);
  locks[j]=locks[j]===p?null:p;picked=null;solve();drawTable();
}

/* ---------- numbers ---------- */
function drawNumbers(){
  const s=summary(plan,value),b=summary(base,value),free=assign(value,people.map(p=>p.max),{maximize:maximize()}),best=summary(free,value),same=b.covered===s.covered;
  $('title').textContent=locks.some(p=>p!=null)?'Your plan':'Best plan';$('titleValue').textContent=show(s.total)+' in total';
  $('rTotal').textContent=show(s.total);$('rTotalText').textContent=goal()==='cost'?'total cost':goal()==='hours'?'total hours':'total score';
  const diff=maximize()?s.total-b.total:b.total-s.total;
  $('rSaved').textContent=same?(diff<0?'–':'')+show(Math.abs(diff)):s.covered>b.covered?'+'+(s.covered-b.covered)+(s.covered-b.covered===1?' job':' jobs'):'–';
  $('rSavedText').textContent=same?(maximize()?'gained':'saved')+(b.total?', '+num(Math.round(1000*Math.abs(diff)/Math.abs(b.total))/10)+'%':'')+(diff<0?' less':'')+' compared with assigning jobs one at a time':'covered compared with assigning jobs one at a time';
  $('rCovered').textContent=s.covered+' / '+jobs.length;$('rPeople').textContent=people.filter((_,p)=>jobsOf(p).length).length+' / '+people.length;
  const extra=maximize()?best.total-s.total:s.total-best.total,held=locks.some(p=>p!=null);$('fixedBox').hidden=!held;
  if(held)$('fixedText').textContent=extra>.004&&best.covered===s.covered?'Your fixed choices '+(maximize()?'give up ':'add ')+show(Math.round(extra*100)/100)+' compared with the best plan.':best.covered>s.covered?'Your fixed choices leave more jobs uncovered.':'Your fixed choices do not make the plan any worse.';
  $('matrixTitle').textContent=goal()==='cost'?'Costs ($)':goal()==='hours'?'Hours':'Scores';
  const body=$('plan');body.replaceChildren();
  people.forEach((p,i)=>{const js=jobsOf(i),tr=el('tr'),t=js.reduce((a,j)=>a+value[i][j],0);for(const x of [p.name,js.length?js.map(j=>jobs[j]).join(', '):'Free',js.length?show(Math.round(t*100)/100):'–'])tr.append(el('td','',x));body.append(tr);});
  const open=jobs.filter((_,j)=>plan[j]<0);if(open.length){const tr=el('tr');for(const x of ['Not covered',open.join(', '),'–'])tr.append(el('td','',x));body.append(tr);}
  document.querySelectorAll('#matrix td[data-p]').forEach(td=>td.classList.toggle('chosen',plan[td.dataset.j]===+td.dataset.p));
}
function drawTable(){
  const head=$('matrixHead'),body=$('matrix');head.replaceChildren();body.replaceChildren();
  const input=(type,val,label,save)=>{const i=el('input');i.type=type;i.value=val??'';i.setAttribute('aria-label',label);if(type==='number'){i.step='any';}else i.maxLength=40;i.onchange=()=>{if(save(i)===false)i.value=val??'';};return i;};
  const cross=(label,go,off)=>{const b=el('button','cross','×');b.type='button';b.setAttribute('aria-label',label);b.disabled=off;b.onclick=go;return b;};
  const tr=el('tr');tr.append(el('th','','Person'),el('th','','Max jobs'));
  jobs.forEach((name,j)=>{const th=el('th'),wrap=el('div','job-head');wrap.append(input('text',name,'Job '+(j+1)+' name',i=>{if(!i.value.trim())return false;jobs[j]=i.value.trim();changed(true);}),cross('Remove '+name,()=>{jobs.splice(j,1);locks.splice(j,1);value.forEach(r=>r.splice(j,1));changed(true);},jobs.length<2));th.append(wrap);tr.append(th);});
  tr.append(el('th'));head.append(tr);
  people.forEach((p,i)=>{
    const row=el('tr'),cell=(e,cls)=>{const td=el('td',cls);td.append(e);row.append(td);return td;};
    cell(input('text',p.name,'Person '+(i+1)+' name',x=>{if(!x.value.trim())return false;p.name=x.value.trim();changed(true);}));
    cell(input('number',p.max,p.name+' maximum jobs',x=>{const v=Number(x.value);if(x.value===''||!Number.isInteger(v)||v<0||v>MAX_JOBS){say('Max jobs must be a whole number from 0 to '+MAX_JOBS+'.',true);return false;}p.max=v;changed(true);}),'max');
    jobs.forEach((n,j)=>{const td=cell(input('number',value[i][j],p.name+', '+n,x=>{if(x.value==='')value[i][j]=null;else{const v=Number(x.value);if(!Number.isFinite(v)||v<0||v>1e7){say('Enter zero or more, or leave it blank if they cannot do the job.',true);return false;}value[i][j]=v;}changed(true);}));td.dataset.p=i;td.dataset.j=j;td.classList.toggle('chosen',plan[j]===i);});
    cell(cross('Remove '+p.name,()=>{people.splice(i,1);value.splice(i,1);locks=locks.map(q=>q==null||q===i?null:q>i?q-1:q);changed(true);},people.length<2));body.append(row);
  });
  $('addPerson').disabled=people.length>=MAX_PEOPLE;$('addJob').disabled=jobs.length>=MAX_JOBS;
}

/* ---------- events ---------- */
$('set').onchange=loadSet;$('shuffle').onclick=()=>{seed++;loadSet();};
$('goal').onchange=()=>{solve();drawTable();};
$('setMax').onclick=()=>{const v=Number($('maxAll').value);if($('maxAll').value===''||!Number.isInteger(v)||v<0||v>MAX_JOBS)return say('Max jobs must be a whole number from 0 to '+MAX_JOBS+'.',true);people.forEach(p=>p.max=v);changed(true);};
$('clearLocks').onclick=()=>{locks=jobs.map(()=>null);picked=null;solve();drawTable();};
$('addPerson').onclick=()=>{people.push({name:'Person '+(people.length+1),max:1});value.push(jobs.map(()=>null));changed(true);};
$('addJob').onclick=()=>{jobs.push('Job '+(jobs.length+1));value.forEach(r=>r.push(null));locks.push(null);changed(true);};
$('usePaste').onclick=()=>{
  try{
    const rows=$('paste').value.split(/\r?\n/).filter(l=>l.trim()).map(l=>{const tab=l.includes('\t');return (tab?l.split('\t'):l.split(',')).map(x=>{x=x.trim().replace(/^"|"$/g,'');return {text:x,n:x===''||/^(-|–|n\/?a|x)$/i.test(x)?null:Number((tab?x.replace(/,(?=\d{3}\b)/g,''):x).replace(/[$€£\s]|h$/gi,''))};});});
    if(rows.length<2||rows[0].length<2)throw Error('Paste a header row of jobs and at least one person.');
    const head=rows.shift(),cap=head.findIndex((c,k)=>k&&/^max/i.test(c.text)),cols=head.map((_,k)=>k).filter(k=>k&&k!==cap);
    if(rows.length>MAX_PEOPLE||cols.length>MAX_JOBS)throw Error('Up to '+MAX_PEOPLE+' people and '+MAX_JOBS+' jobs.');
    const limit=Math.ceil(cols.length/rows.length);
    const next=rows.map((r,i)=>cols.map(k=>{const c=r[k];if(!c||c.n===null)return null;if(!Number.isFinite(c.n)||c.n<0)throw Error('Check the number for '+r[0].text+', '+head[k].text+'.');return c.n;}));
    const crew=rows.map((r,i)=>{const m=cap>0?r[cap]?.n:limit;if(!Number.isInteger(m)||m<0||m>MAX_JOBS)throw Error('Check max jobs for '+r[0].text+'.');return {name:(r[0].text||'Person '+(i+1)).slice(0,40),max:m};});
    people=crew;jobs=cols.map((k,j)=>(head[k].text||'Job '+(j+1)).slice(0,40));value=next;locks=[];changed(true);$('pasteBox').open=false;$('pasteText').textContent='';
  }catch(e){$('pasteText').textContent=e.message;}
};
$('download').onclick=()=>{
  const q=v=>'"'+String(v).replaceAll('"','""').replace(/^([=+@-])/,"'$1")+'"';
  const csv='job,person,'+goal()+'\n'+jobs.map((n,j)=>[q(n),plan[j]>=0?q(people[plan[j]].name):'"Not covered"',plan[j]>=0?value[plan[j]][j]:''].join(',')).join('\n');
  const a=el('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download='assignment-plan.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
};
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&picked!=null){picked=null;drawBoard();describe();}});
let busy=0;addEventListener('resize',()=>{cancelAnimationFrame(busy);busy=requestAnimationFrame(drawBoard);});
loadSet();
