// Heterogeneous fixed fleet, single depot, closed routes, no split deliveries.
// Costs: fixed per dispatched vehicle plus variable per distance unit.
import {inputError,validate,routeDistance,routeSchedule,seeded,edgeCost} from './engine.mjs';

export function fleetError(fleet){
  if(!Array.isArray(fleet)||!fleet.length||fleet.length>12)return 'Define 1–12 vehicle types.';
  for(const f of fleet){
    if(!f||typeof f.name!=='string'||!f.name.trim()||f.name.length>60||
       !Number.isFinite(f.capacity)||f.capacity<=0||!Number.isInteger(f.count)||f.count<1||
       !Number.isFinite(f.fixed)||f.fixed<0||!Number.isFinite(f.rate)||f.rate<0)
      return 'Each vehicle type needs a name, positive capacity, whole quantity ≥ 1, and nonnegative costs.';
  }
  if(fleet.reduce((s,f)=>s+f.count,0)>60)return 'A maximum of 60 vehicles is supported.';
  if(new Set(fleet.map(f=>f.name.trim().toLowerCase())).size!==fleet.length)return 'Use unique vehicle type names.';
  return null;
}
// access[i][f] is true iff customer i may be served by vehicle type f.
// A null matrix preserves the unrestricted heterogeneous fleet model.
export function accessError(pts,fleet,access){
  if(access==null)return null;
  if(!Array.isArray(access)||access.length!==pts.length||access.some(row=>!Array.isArray(row)||row.length!==fleet.length||row.some(v=>typeof v!=='boolean')))
    return 'Accessibility must contain one boolean per customer and vehicle type.';
  if(access[0].some(v=>!v))return 'All vehicle types must be allowed at the depot.';
  const exclusive=fleet.map(()=>0);
  for(let i=1;i<pts.length;i++){
    const label=pts[i].id||('Customer '+i);
    const eligible=fleet.map((f,j)=>access[i][j]&&pts[i].demand<=f.capacity+1e-7?j:-1).filter(j=>j>=0);
    if(!access[i].some(Boolean))return label+' has no permitted vehicle type.';
    if(!eligible.length)return label+' exceeds the capacity of every permitted vehicle type.';
    if(eligible.length===1)exclusive[eligible[0]]+=pts[i].demand;
  }
  for(let f=0;f<fleet.length;f++)if(exclusive[f]>fleet[f].capacity*fleet[f].count+1e-7)
    return 'Demand exclusively requiring '+fleet[f].name+' exceeds its available fleet capacity.';
  return null;
}
export function fleetInputError(pts,fleet,matrix=null,timing=null,access=null){
  const e=fleetError(fleet);if(e)return e;
  const max=Math.max(...fleet.map(f=>f.capacity)),k=fleet.reduce((s,f)=>s+f.count,0);
  const basic=inputError(pts,max,k,matrix,timing);if(basic)return basic;
  if(pts.slice(1).reduce((s,p)=>s+p.demand,0)>fleet.reduce((s,f)=>s+f.count*f.capacity,0)+1e-7)
    return 'Total demand exceeds available heterogeneous fleet capacity.';
  return accessError(pts,fleet,access);
}
export function fleetRouteCost(route,type,pts,matrix=null){
  return route.length?type.fixed+type.rate*routeDistance(route,pts,matrix):0;
}
export function validateFleet(routes,routeTypes,pts,fleet,matrix=null,timing=null,access=null){
  const err=fleetInputError(pts,fleet,matrix,timing,access);if(err)return {ok:false,error:err};
  const k=fleet.reduce((s,f)=>s+f.count,0),max=Math.max(...fleet.map(f=>f.capacity));
  if(!Array.isArray(routes)||!Array.isArray(routeTypes)||routes.length!==routeTypes.length||routes.some(r=>!Array.isArray(r)||!r.length))return {ok:false,error:'Missing or invalid vehicle assignment'};
  const base=validate(routes,pts,max,k,matrix,timing);if(!base.ok)return base;
  const used=fleet.map(()=>0);let fixedCost=0,variableCost=0,distance=0;
  for(let i=0;i<routes.length;i++){
    const t=routeTypes[i],f=fleet[t];if(!Number.isInteger(t)||!f)return {ok:false,error:'Invalid vehicle type'};
    if(++used[t]>f.count)return {ok:false,error:'Vehicle type availability exceeded'};
    if(access&&routes[i].some(j=>!access[j][t]))return {ok:false,error:'Vehicle type is not permitted at a customer site'};
    if(routes[i].reduce((s,j)=>s+pts[j].demand,0)>f.capacity+1e-7)return {ok:false,error:'Vehicle type capacity exceeded'};
    const d=routeDistance(routes[i],pts,matrix);distance+=d;fixedCost+=f.fixed;variableCost+=f.rate*d;
  }
  return {ok:true,objective:fixedCost+variableCost,fixedCost,variableCost,distance,used};
}
const load=(r,pts)=>r.reduce((s,i)=>s+pts[i].demand,0);
const pack=(bins,slots)=>({routes:bins.filter(r=>r.length).map(r=>r.slice()),routeTypes:bins.flatMap((r,i)=>r.length?[slots[i]]:[])});
export function annealFleet(pts,fleet,seconds,seed=42,progress=()=>{},matrix=null,timing=null,access=null){
  const error=fleetInputError(pts,fleet,matrix,timing,access);if(error)throw Error(error);
  const start=performance.now(),budget=Math.max(1,seconds*1000),deadline=start+budget,rng=seeded(seed);
  const slots=fleet.flatMap((f,t)=>Array(f.count).fill(t)),k=slots.length;
  const cap=i=>fleet[slots[i]].capacity,cost=(r,i)=>fleetRouteCost(r,fleet[slots[i]],pts,matrix);
  const valid=(r,i)=>load(r,pts)<=cap(i)+1e-8&&(!access||r.every(j=>access[j][slots[i]]))&&(!timing||routeSchedule(r,timing).ok);
  let best=null,bestCost=Infinity,bins=null,history=[],iterations=0,baseline=null,last=start;
  const t=()=>(performance.now()-start)/1000;
  function record(candidate,phase){
    const p=pack(candidate,slots),v=validateFleet(p.routes,p.routeTypes,pts,fleet,matrix,timing,access);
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
    const ids=pts.slice(1).map((_,i)=>i+1),style=attempt%5;
    if(style===0)ids.sort((a,b)=>(access?access[a].filter(Boolean).length-access[b].filter(Boolean).length:0)||pts[b].demand-pts[a].demand);
    else if(style===1&&timing)ids.sort((a,b)=>timing.windows[a].late-timing.windows[b].late);
    else if(style===2)ids.sort((a,b)=>Math.atan2(pts[a].y-pts[0].y,pts[a].x-pts[0].x)-Math.atan2(pts[b].y-pts[0].y,pts[b].x-pts[0].x));
    else for(let i=ids.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
    const candidate=slots.map(()=>[]);let ok=true;
    for(const id of ids){
      if(performance.now()>=deadline){ok=false;break;}
      const opts=[],empty=new Set();
      for(let a=0;a<k;a++){
        const r=candidate[a];if((access&&!access[id][slots[a]])||load(r,pts)+pts[id].demand>cap(a)+1e-8)continue;
        if(!r.length){if(empty.has(slots[a]))continue;empty.add(slots[a]);}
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
  const p=pack(best,slots),v=validateFleet(p.routes,p.routeTypes,pts,fleet,matrix,timing,access);
  const runtime=t();history.push({t:runtime,cost:v.objective});
  return {status:'Feasible heuristic · time limit',...p,objective:v.objective,baseline,runtime,history,iterations,verified:v.ok};
}

const arc=(i,j,f)=>'x_'+i+'_'+j+'_'+f;
export function buildFleetLP(pts,fleet,matrix=null,timing=null,access=null){
  const err=fleetInputError(pts,fleet,matrix,timing,access);if(err)throw Error(err);
  const n=pts.length,F=fleet.length,types=fleet.map((_,i)=>i),customers=pts.slice(1).map((_,i)=>i+1),nodes=[0,...customers];
  const Q=Math.max(...fleet.map(f=>f.capacity)),arcs=[];
  for(const f of types)for(const i of nodes)for(const j of nodes)if(i!==j)arcs.push([i,j,f]);
  const x=(i,j)=>types.map(f=>arc(i,j,f)).join(' + '),u=i=>'u_'+i,tm=i=>'t_'+i;
  const lin=(terms)=>terms.map(([c,v],i)=> (i===0?(c<0?'- ':''):(c<0?' - ':' + '))+Math.abs(c).toFixed(9)+' '+v).join('');
  const L=['Minimize',' obj: '+lin(arcs.map(([i,j,f])=>[fleet[f].rate*edgeCost(i,j,pts,matrix)+(i===0?fleet[f].fixed:0),arc(i,j,f)])),'Subject To'];
  for(const i of customers){
    L.push(' serve_'+i+': '+nodes.filter(j=>j!==i).map(j=>x(j,i)).join(' + ')+' = 1');
    for(const f of types){
      const other=nodes.filter(j=>j!==i);
      L.push(' flow_'+i+'_'+f+': '+other.map(j=>arc(j,i,f)).join(' + ')+' - '+other.map(j=>arc(i,j,f)).join(' - ')+' = 0');
      if(access&&!access[i][f])L.push(' access_'+i+'_'+f+': '+other.map(j=>arc(j,i,f)).join(' + ')+' = 0');
    }
    // The selected incoming vehicle type determines the cumulative-load upper bound.
    L.push(' cap_'+i+': '+u(i)+' - '+types.flatMap(f=>nodes.filter(j=>j!==i).map(j=>fleet[f].capacity+' '+arc(j,i,f))).join(' - ')+' <= 0');
    // Set first-customer cumulative load to its own demand.
    L.push(' first_load_'+i+': '+u(i)+' + '+types.map(f=>(Q-pts[i].demand)+' '+arc(0,i,f)).join(' + ')+' <= '+Q);
  }
  for(const f of types)L.push(' fleet_'+f+': '+customers.map(j=>arc(0,j,f)).join(' + ')+' <= '+fleet[f].count,
    ' depot_'+f+': '+customers.map(j=>arc(0,j,f)).join(' + ')+' - '+customers.map(i=>arc(i,0,f)).join(' - ')+' = 0');
  // Aggregate capacity by type strengthens the relaxation even before individual routes are integral.
  for(const f of types){
    L.push(' type_capacity_'+f+': '+customers.flatMap(i=>nodes.filter(j=>j!==i).map(j=>pts[i].demand+' '+arc(j,i,f))).join(' + ')+' - '+customers.map(j=>fleet[f].capacity+' '+arc(0,j,f)).join(' - ')+' <= 0');
    for(const i of customers)for(const j of customers)if(i!==j&&pts[i].demand+pts[j].demand>fleet[f].capacity+1e-8)L.push(' impossible_'+i+'_'+j+'_'+f+': '+arc(i,j,f)+' = 0');
  }
  for(const i of customers)for(const j of customers)if(i!==j)L.push(' load_'+i+'_'+j+': '+u(i)+' - '+u(j)+' + '+types.map(f=>Q+' '+arc(i,j,f)).join(' + ')+' <= '+(Q-pts[j].demand));
  if(timing){
    const {travel,windows:w}=timing;
    for(const i of customers){
      const first=w[0].early+travel[0][i],m0=Math.max(0,first-w[i].early);
      L.push(' depart_'+i+': '+tm(i)+' - '+types.map(f=>m0+' '+arc(0,i,f)).join(' - ')+' >= '+(first-m0));
      const last=w[i].service+travel[i][0],mr=Math.max(0,w[i].late+last-w[0].late);
      L.push(' return_'+i+': '+tm(i)+' + '+types.map(f=>mr+' '+arc(i,0,f)).join(' + ')+' <= '+(w[0].late+mr-last));
      for(const j of customers)if(i!==j){
        const step=w[i].service+travel[i][j],m=Math.max(0,w[i].late+step-w[j].early);
        L.push(' time_'+i+'_'+j+': '+tm(i)+' - '+tm(j)+' + '+types.map(f=>m+' '+arc(i,j,f)).join(' + ')+' <= '+(m-step));
      }
    }
  }
  L.push('Bounds');for(const i of customers){L.push(' '+pts[i].demand+' <= '+u(i)+' <= '+Q);if(timing)L.push(' '+timing.windows[i].early+' <= '+tm(i)+' <= '+timing.windows[i].late);}
  L.push('Binary',...arcs.map(([i,j,f])=>' '+arc(i,j,f)),'End');return L.join('\n');
}
export async function mipFleet(pts,fleet,seconds,seed=42,progress=()=>{},matrix=null,timing=null,access=null){
  const start=performance.now(),{default:loadHighs}=await import('./vendor/highs.mjs'),highs=await loadHighs();
  const model=highs.createModel({format:'lp',data:buildFleetLP(pts,fleet,matrix,timing,access)});
  const n=pts.length,F=fleet.length,idx=Array.from({length:F},(_,f)=>Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?-1:model.getColByName(arc(i,j,f)))));
  let best=null,bestCost=Infinity,lowerBound=null,gap=null,history=[],last=0,nodes=null;
  const t=()=>(performance.now()-start)/1000,finite=v=>Number.isFinite(Number(v))&&Math.abs(Number(v))<1e25?Number(v):null;
  function extract(vals){
    if(!vals)return null;const routes=[],routeTypes=[];
    for(let f=0;f<F;f++){
      const has=(i,j)=>i!==j&&vals[idx[f][i][j]]>.5;
      for(let j=1;j<n;j++)if(has(0,j)){
        const r=[],seen=new Set();let i=j;
        while(i!==0&&!seen.has(i)){r.push(i);seen.add(i);let next=-1;for(let p=0;p<n;p++)if(has(i,p)){next=p;break;}if(next<0)return null;i=next;}
        if(i!==0)return null;routes.push(r);routeTypes.push(f);
      }
    }
    const v=validateFleet(routes,routeTypes,pts,fleet,matrix,timing,access);
    return v.ok?{routes,routeTypes,objective:v.objective}:null;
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
    return {status:status==='optimal'&&best?'Optimal':status==='infeasible'?'Infeasible':best?'Feasible · '+status:'No feasible solution · '+status,routes:best?.routes??null,routeTypes:best?.routeTypes??null,objective:best?bestCost:null,lowerBound,gap,runtime,history,verified:!!best,engine:'HiGHS WASM',nodes};
  }finally{model.dispose();}
}
