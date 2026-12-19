// Closed multi-depot VRP with depot/type-specific vehicle availability.
import {edgeCost,routeDistance,routeSchedule,matrixError,timingError,seeded} from './engine.mjs';
const customers=(pts,md)=>pts.map((_,i)=>i).filter(i=>!md.depots.includes(i));
const layers=md=>md.depots.flatMap((d,k)=>md.types.flatMap((f,t)=>md.counts[k][t]>0?[{d,t,n:md.counts[k][t],f}]:[]));
const load=(r,pts)=>r.reduce((s,i)=>s+pts[i].demand,0);
export const mdCost=(r,d,f,pts,matrix)=>r.length?f.fixed+f.rate*routeDistance(r,pts,matrix,d):0;
export function mdInputError(pts,md,matrix=null,timing=null,access=null){
 const e=matrixError(matrix,pts.length)||timingError(timing,pts.length);if(e)return e;
 if(!md||!Array.isArray(md.depots)||!md.depots.includes(0)||md.depots.length>8||new Set(md.depots).size!==md.depots.length||md.depots.some(d=>!Number.isInteger(d)||!pts[d]||pts[d].demand!==0||(timing&&timing.windows[d].service!==0)))return 'Use 1–8 distinct depots with zero demand and service duration.';
 const cs=customers(pts,md);if(!cs.length||cs.length>100)return 'Add 1–100 customers.';
 if(pts.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y))||cs.some(i=>!Number.isFinite(pts[i].demand)||pts[i].demand<=0))return 'Use finite coordinates and positive customer demands.';
 if(!Array.isArray(md.types)||!md.types.length||md.types.length>12||md.types.some(f=>typeof f.name!=='string'||!f.name.trim()||!Number.isFinite(f.capacity)||f.capacity<=0||!Number.isFinite(f.fixed)||f.fixed<0||!Number.isFinite(f.rate)||f.rate<0)||new Set(md.types.map(f=>f.name.trim().toLowerCase())).size!==md.types.length)return 'Define 1–12 unique vehicle types with positive capacity and nonnegative costs.';
 if(!Array.isArray(md.counts)||md.counts.length!==md.depots.length||md.counts.some(r=>!Array.isArray(r)||r.length!==md.types.length||r.some(n=>!Number.isInteger(n)||n<0)))return 'Enter nonnegative whole vehicle quantities at each depot.';
 const ls=layers(md),k=ls.reduce((s,l)=>s+l.n,0);if(k<1||k>60)return 'Provide 1–60 vehicles across all depots.';
 if(access&&(!Array.isArray(access)||access.length!==pts.length||access.some(r=>!Array.isArray(r)||r.length!==md.types.length||r.some(v=>typeof v!=='boolean'))))return 'Invalid accessibility matrix.';
 if(cs.some(i=>!ls.some(l=>l.f.capacity>=pts[i].demand&&(!access||access[i][l.t]))))return 'A customer exceeds every available compatible vehicle capacity.';
 if(load(cs,pts)>ls.reduce((s,l)=>s+l.n*l.f.capacity,0)+1e-7)return 'Total demand exceeds available capacity across depots.';
 return null;
}
export function validateMD(routes,types,depots,pts,md,matrix=null,timing=null,access=null){
 const e=mdInputError(pts,md,matrix,timing,access);if(e)return {ok:false,error:e};
 const bad=error=>({ok:false,error});
 if(!Array.isArray(routes)||!Array.isArray(types)||!Array.isArray(depots)||routes.length!==types.length||routes.length!==depots.length||routes.some(r=>!Array.isArray(r)||!r.length))return bad('Missing depot or vehicle assignment.');
 const cs=new Set(customers(pts,md)),seen=new Set(),used=md.types.map(()=>0),usedByDepot=md.counts.map(r=>r.map(()=>0));
 let fixedCost=0,variableCost=0,distance=0;
 for(let a=0;a<routes.length;a++){
  const d=depots[a],t=types[a],k=md.depots.indexOf(d),f=md.types[t],r=routes[a];
  if(k<0||!Number.isInteger(t)||!f||++usedByDepot[k][t]>md.counts[k][t])return bad('Depot fleet availability exceeded.');
  used[t]++;
  for(const i of r){if(!cs.has(i)||seen.has(i))return bad('Duplicate, depot, or invalid customer in route.');if(access&&!access[i][t])return bad('Vehicle type is prohibited at a customer.');seen.add(i);}
  if(load(r,pts)>f.capacity+1e-7)return bad('Vehicle capacity exceeded.');
  if(timing&&!routeSchedule(r,timing,d).ok)return bad('Route violates service window or home depot closing time.');
  const z=routeDistance(r,pts,matrix,d);distance+=z;fixedCost+=f.fixed;variableCost+=f.rate*z;
 }
 if(seen.size!==cs.size)return bad('Unserved customer.');
 return {ok:true,objective:fixedCost+variableCost,fixedCost,variableCost,distance,used,usedByDepot};
}
export function annealMD(pts,md,seconds,seed=42,progress=()=>{},matrix=null,timing=null,access=null){
  const error=mdInputError(pts,md,matrix,timing,access);if(error)throw Error(error);
  const start=performance.now(),budget=Math.max(1,seconds*1000),deadline=start+budget,rng=seeded(seed);
  const slots=layers(md).flatMap(l=>Array(l.n).fill(l)),k=slots.length;
  const pack=bins=>({routes:bins.filter(r=>r.length).map(r=>r.slice()),routeTypes:bins.flatMap((r,i)=>r.length?[slots[i].t]:[]),routeDepots:bins.flatMap((r,i)=>r.length?[slots[i].d]:[])});
  const cap=i=>slots[i].f.capacity,cost=(r,i)=>mdCost(r,slots[i].d,slots[i].f,pts,matrix);
  const valid=(r,i)=>load(r,pts)<=cap(i)+1e-8&&(!access||r.every(j=>access[j][slots[i].t]))&&(!timing||routeSchedule(r,timing,slots[i].d).ok);
  let best=null,bestCost=Infinity,bins=null,history=[],iterations=0,baseline=null,last=start;
  const t=()=>(performance.now()-start)/1000;
  function record(candidate,phase){
    const p=pack(candidate),v=validateMD(p.routes,p.routeTypes,p.routeDepots,pts,md,matrix,timing,access);
    if(v.ok&&v.objective<bestCost-1e-8){
      best=candidate.map(r=>r.slice());bestCost=v.objective;
      if(baseline===null)baseline=bestCost;
      history.push({t:t(),cost:bestCost});
      progress({...p,t:t(),cost:bestCost,baseline,iterations,phase});last=performance.now();
    }
  }
  // Vary ordering and insertion choice; slots represent real finite vehicles.
  for(let attempt=0;performance.now()<deadline&&(attempt<100||!best);attempt++){
    if(best&&performance.now()>start+budget*.22)break;
    const ids=customers(pts,md),style=attempt%5;
    if(style===0)ids.sort((a,b)=>(access?access[a].filter(Boolean).length-access[b].filter(Boolean).length:0)||pts[b].demand-pts[a].demand);
    else if(style===1&&timing)ids.sort((a,b)=>timing.windows[a].late-timing.windows[b].late);
    else if(style===2)ids.sort((a,b)=>Math.atan2(pts[a].y-pts[0].y,pts[a].x-pts[0].x)-Math.atan2(pts[b].y-pts[0].y,pts[b].x-pts[0].x));
    else for(let i=ids.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
    const candidate=slots.map(()=>[]);let ok=true;
    for(const id of ids){
      if(performance.now()>=deadline){ok=false;break;}
      const opts=[],empty=new Set();
      for(let a=0;a<k;a++){
        const r=candidate[a];if((access&&!access[id][slots[a].t])||load(r,pts)+pts[id].demand>cap(a)+1e-8)continue;
        if(!r.length){if(empty.has(slots[a].d+','+slots[a].t))continue;empty.add(slots[a].d+','+slots[a].t);}
        const old=cost(r,a);
        for(let j=0;j<=r.length;j++){
          const copy=r.slice();copy.splice(j,0,id);
          if(valid(copy,a))opts.push({a,copy,delta:cost(copy,a)-old});
        }
      }
      if(!opts.length){ok=false;break;}
      opts.sort((a,b)=>a.delta-b.delta);
      const pick=opts[attempt%3===0?0:Math.floor(rng()*Math.min(4,opts.length))];candidate[pick.a]=pick.copy;
    }
    if(ok)record(candidate,'Constructing fleet solution');
    if(!best&&performance.now()-last>500){progress({t:t(),iterations,phase:'Constructing fleet solution'});last=performance.now();}
  }
  if(!best)return {status:'No feasible solution found by SA',routes:null,runtime:t(),history,verified:false};
  bins=best.map(r=>r.slice());let current=bestCost;
  const T0=Math.max(1,bestCost/Math.max(4,pts.length-1)*.45);
  while(performance.now()<deadline){
    iterations++;
    if((iterations&1023)===0&&performance.now()-last>500){progress({t:t(),cost:bestCost,baseline,iterations});last=performance.now();}
    const a=Math.floor(rng()*k),b=Math.floor(rng()*k);if(!bins[a].length)continue;
    let ra=bins[a].slice(),rb=a===b?ra:bins[b].slice();
    const ia=Math.floor(rng()*ra.length),op=rng();
    if(op<.43){const [id]=ra.splice(ia,1);rb.splice(Math.floor(rng()*(rb.length+1)),0,id);}
    else if(op<.70&&rb.length){const ib=Math.floor(rng()*rb.length);[ra[ia],rb[ib]]=[rb[ib],ra[ia]];}
    else if(op<.85&&a===b&&ra.length>1){const ib=Math.floor(rng()*ra.length),lo=Math.min(ia,ib),hi=Math.max(ia,ib);ra.splice(lo,hi-lo+1,...ra.slice(lo,hi+1).reverse());}
    else if(a!==b){[ra,rb]=[rb,ra];} // Entire-route type reassignment or exchange.
    else continue;
    if(!valid(ra,a)||(a!==b&&!valid(rb,b)))continue;
    const delta=cost(ra,a)-cost(bins[a],a)+(a===b?0:cost(rb,b)-cost(bins[b],b));
    const temp=T0*Math.pow(.003,Math.min(1,(performance.now()-start)/budget));
    if(delta<=0||rng()<Math.exp(-delta/Math.max(.0001,temp))){
      bins[a]=ra;if(a!==b)bins[b]=rb;current+=delta;
      if(current<bestCost-1e-8){record(bins,'Searching');current=bins.reduce((s,r,i)=>s+cost(r,i),0);}
    }
  }
  const p=pack(best),v=validateMD(p.routes,p.routeTypes,p.routeDepots,pts,md,matrix,timing,access);
  const runtime=t();history.push({t:runtime,cost:v.objective});
  return {status:'Feasible heuristic · time limit',...p,objective:v.objective,baseline,runtime,history,iterations,verified:v.ok};
}

const arc=(i,j,l)=>'x_'+i+'_'+j+'_'+l;
export function buildMDLP(pts,md,matrix=null,timing=null,access=null){
 const err=mdInputError(pts,md,matrix,timing,access);if(err)throw Error(err);
 const cs=customers(pts,md),ls=layers(md),Q=Math.max(...ls.map(l=>l.f.capacity)),arcs=[],u=i=>'u_'+i,tm=i=>'t_'+i;
 const incoming=i=>ls.flatMap((l,k)=>[l.d,...cs].filter(j=>j!==i).map(j=>[j,i,k]));
 const lin=terms=>terms.map(([c,v],i)=>(i===0?(c<0?'- ':''):(c<0?' - ':' + '))+Math.abs(c).toFixed(9)+' '+v).join('')||'0';
 for(const [k,l] of ls.entries())for(const i of [l.d,...cs])for(const j of [l.d,...cs])if(i!==j)arcs.push([i,j,k]);
 const L=['Minimize',' obj: '+lin(arcs.map(([i,j,k])=>[ls[k].f.rate*edgeCost(i,j,pts,matrix)+(i===ls[k].d?ls[k].f.fixed:0),arc(i,j,k)])),'Subject To'];
 for(const i of cs){
  L.push(' serve_'+i+': '+incoming(i).map(a=>arc(...a)).join(' + ')+' = 1');
  L.push(' cap_'+i+': '+lin([[1,u(i)],...incoming(i).map(([j,i,k])=>[-ls[k].f.capacity,arc(j,i,k)])])+' <= 0');
  L.push(' first_load_'+i+': '+lin([[1,u(i)],...ls.map((l,k)=>[Q-pts[i].demand,arc(l.d,i,k)])])+' <= '+Q);
  for(const [k,l] of ls.entries()){
   const others=[l.d,...cs].filter(j=>j!==i);
   L.push(' flow_'+i+'_'+k+': '+lin([...others.map(j=>[1,arc(j,i,k)]),...others.map(j=>[-1,arc(i,j,k)])])+' = 0');
   if(access&&!access[i][l.t])L.push(' access_'+i+'_'+k+': '+others.map(j=>arc(j,i,k)).join(' + ')+' = 0');
   if(timing){const {travel,windows:w}=timing,first=w[l.d].early+travel[l.d][i],m=Math.max(0,first-w[i].early),last=w[i].service+travel[i][l.d],mr=Math.max(0,w[i].late+last-w[l.d].late);
    L.push(' depart_'+i+'_'+k+': '+lin([[1,tm(i)],[-m,arc(l.d,i,k)]])+' >= '+(first-m));
    L.push(' return_'+i+'_'+k+': '+lin([[1,tm(i)],[mr,arc(i,l.d,k)]])+' <= '+(w[l.d].late+mr-last));
   }
  }
 }
 for(const [k,l] of ls.entries()){
  L.push(' fleet_'+k+': '+cs.map(j=>arc(l.d,j,k)).join(' + ')+' <= '+l.n);
  L.push(' depot_'+k+': '+lin([...cs.map(j=>[1,arc(l.d,j,k)]),...cs.map(j=>[-1,arc(j,l.d,k)])])+' = 0');
  L.push(' layer_capacity_'+k+': '+lin([...cs.flatMap(i=>[l.d,...cs].filter(j=>j!==i).map(j=>[pts[i].demand,arc(j,i,k)])),...cs.map(j=>[-l.f.capacity,arc(l.d,j,k)])])+' <= 0');
 }
 for(const i of cs)for(const j of cs)if(i!==j){
  L.push(' load_'+i+'_'+j+': '+lin([[1,u(i)],[-1,u(j)],...ls.map((_,k)=>[Q,arc(i,j,k)])])+' <= '+(Q-pts[j].demand));
  if(timing){const {travel,windows:w}=timing,step=w[i].service+travel[i][j],m=Math.max(0,w[i].late+step-w[j].early);L.push(' time_'+i+'_'+j+': '+lin([[1,tm(i)],[-1,tm(j)],...ls.map((_,k)=>[m,arc(i,j,k)])])+' <= '+(m-step));}
 }
 L.push('Bounds');for(const i of cs){L.push(' '+pts[i].demand+' <= '+u(i)+' <= '+Q);if(timing)L.push(' '+timing.windows[i].early+' <= '+tm(i)+' <= '+timing.windows[i].late);}
 L.push('Binary',...arcs.map(a=>' '+arc(...a)),'End');return L.join('\n');
}
export async function mipMD(pts,md,seconds,seed=42,progress=()=>{},matrix=null,timing=null,access=null){
  const start=performance.now(),{default:loadHighs}=await import('./vendor/highs.mjs'),highs=await loadHighs();
  const model=highs.createModel({format:'lp',data:buildMDLP(pts,md,matrix,timing,access)});
  const cs=customers(pts,md),ls=layers(md),idx=ls.map((l,k)=>new Map([l.d,...cs].flatMap(i=>[l.d,...cs].filter(j=>j!==i).map(j=>[i+','+j,model.getColByName(arc(i,j,k))]))));
  let best=null,bestCost=Infinity,lowerBound=null,gap=null,history=[],last=0,nodes=null;
  const t=()=>(performance.now()-start)/1000,finite=v=>Number.isFinite(Number(v))&&Math.abs(Number(v))<1e25?Number(v):null;
  function extract(vals){
    if(!vals)return null;const routes=[],routeTypes=[],routeDepots=[];
    for(const [k,l] of ls.entries()){
      const ns=[l.d,...cs],has=(i,j)=>i!==j&&vals[idx[k].get(i+','+j)]>.5;
      for(const j of cs)if(has(l.d,j)){
        const r=[],seen=new Set();let i=j;
        while(i!==l.d&&!seen.has(i)){r.push(i);seen.add(i);const next=ns.find(p=>has(i,p));if(next===undefined)return null;i=next;}
        if(i!==l.d)return null;routes.push(r);routeTypes.push(l.t);routeDepots.push(l.d);
      }
    }
    const v=validateMD(routes,routeTypes,routeDepots,pts,md,matrix,timing,access);
    return v.ok?{routes,routeTypes,routeDepots,objective:v.objective}:null;
  }
  function updateBound(raw){
    const b=finite(raw);if(b!==null&&(lowerBound===null||b>lowerBound))lowerBound=b;
    gap=best&&lowerBound!==null?Math.max(0,(bestCost-lowerBound)/Math.max(1e-9,Math.abs(bestCost))):null;
  }
  function report(data,incumbent){
    nodes=finite(data.mip_node_count)??nodes;updateBound(data.mip_dual_bound);
    if(incumbent){const s=extract(data.mip_solution);if(s&&s.objective<bestCost-1e-8){best=s;bestCost=s.objective;updateBound(data.mip_dual_bound);const now=t();history.push({t:now,cost:bestCost});last=performance.now();progress({...best,t:now,cost:bestCost,lowerBound,gap,nodes});return;}}
    if(performance.now()-last>=500){last=performance.now();progress({t:t(),cost:best?bestCost:null,lowerBound,gap,nodes});}
  }
  try{
    model.options.set({time_limit:Math.max(.05,seconds),mip_rel_gap:0,output_flag:false,random_seed:seed%2147483647});
    const cb=highs.constants.callbackType;
    model.run({[cb.mipImprovingSolution]:e=>report(e.data,true),[cb.mipSolution]:e=>report(e.data,true),[cb.mipInterrupt]:e=>report(e.data,false)});
    const code=model.getModelStatus(),status=Object.entries(highs.constants.modelStatus).find(([,v])=>v===code)?.[0]??String(code);
    const bd=finite(model.info.get('mip_dual_bound'));if(bd!==null)lowerBound=bd;
    if(Number(model.info.get('primal_solution_status'))===2){const s=extract(model.getSolution().colValue);if(!s)throw Error('Solver returned an invalid fleet assignment.');if(!best||s.objective<bestCost-1e-8){best=s;bestCost=s.objective;}}
    gap=best&&lowerBound!==null?Math.max(0,(bestCost-lowerBound)/Math.max(1e-9,Math.abs(bestCost))):null;
    const runtime=t();if(best)history.push({t:runtime,cost:bestCost});if(status==='optimal'&&best)gap=0;
    return {status:status==='optimal'&&best?'Optimal':status==='infeasible'?'Infeasible':best?'Feasible · '+status:'No feasible solution · '+status,routes:best?.routes??null,routeTypes:best?.routeTypes??null,routeDepots:best?.routeDepots??null,objective:best?bestCost:null,lowerBound,gap,runtime,history,verified:!!best,engine:'HiGHS WASM',nodes};
  }finally{model.dispose();}
}
