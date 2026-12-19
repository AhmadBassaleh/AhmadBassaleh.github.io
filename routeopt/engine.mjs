export const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
export const edgeCost=(i,j,pts,matrix=null)=>matrix?matrix[i][j]:distance(pts[i],pts[j]);
export function matrixError(matrix,n){
  if(matrix==null)return null;
  if(!Array.isArray(matrix)||matrix.length!==n||matrix.some(r=>!Array.isArray(r)||r.length!==n))return 'The directed cost matrix must be square and match all stops.';
  for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(!Number.isFinite(matrix[i][j])||matrix[i][j]<0||(i===j&&Math.abs(matrix[i][j])>1e-8))return 'Invalid or unreachable cost in the directed matrix. All pairs must have a finite nonnegative cost and zero diagonal.';
  return null;
}
export function routeDistance(route,pts,matrix=null,home=0){let sum=0,prev=home;for(const i of route){sum+=edgeCost(prev,i,pts,matrix);prev=i;}return sum+edgeCost(prev,home,pts,matrix);}
// Time windows are minutes from local midnight. Latest is inclusive service
// start; the depot closes to returning vehicles. A fixed earliest departure is
// without loss of feasibility with static travel times and permitted waiting.
export function timingError(timing,n){
  if(timing==null)return null;
  if(!timing.travel||matrixError(timing.travel,n))return 'Travel-time matrix must contain finite, nonnegative minutes for all stops.';
  if(!Array.isArray(timing.windows)||timing.windows.length!==n)return 'Time windows must match all stops.';
  for(let i=0;i<n;i++){
    const w=timing.windows[i];
    if(!w||![w.early,w.late,w.service].every(Number.isFinite)||w.early<0||w.late>1439||w.early>w.late||w.service<0||w.service>1439||(i===0&&w.service!==0))return 'Enter valid same-day time windows (opening ≤ closing) and nonnegative service durations.';
  }
  return null;
}
function evaluateTiming(route,timing,details=false,home=0){
  if(!timing)return details?null:true;
  const {travel,windows}=timing,departure=windows[home].early;
  let time=departure,prev=home,drive=0,wait=0,service=0;
  const stops=details?[{id:home,arrival:time,start:time,departure:time,wait:0,service:0}]:null;
  if(!route.length)return details?{ok:true,stops,departure,returnTime:departure,drive,wait,service,elapsed:0}:true;
  for(const j of route){
    const leg=travel[prev][j],w=windows[j],arrival=time+leg,start=Math.max(arrival,w.early);
    if(start>w.late+1e-6)return details?{ok:false,error:'Service starts after customer '+j+' closes'}:false;
    time=start+w.service;
    if(time>windows[home].late+1e-6)return details?{ok:false,error:'Route exceeds depot closing time'}:false;
    drive+=leg;wait+=start-arrival;service+=w.service;prev=j;
    if(details)stops.push({id:j,arrival,start,departure:time,wait:start-arrival,service:w.service});
  }
  const leg=travel[prev][home],returnTime=time+leg;
  if(returnTime>windows[home].late+1e-6)return details?{ok:false,error:'Vehicle returns after depot closes'}:false;
  if(!details)return true;
  drive+=leg;stops.push({id:home,arrival:returnTime,start:returnTime,departure:returnTime,wait:0,service:0});
  return {ok:true,stops,departure,returnTime,drive,wait,service,elapsed:returnTime-departure};
}
export function routeSchedule(route,timing,home=0){return evaluateTiming(route,timing,true,home);}
export function validate(routes,pts,cap,k,matrix=null,timing=null){
  const me=matrixError(matrix,pts.length)||timingError(timing,pts.length);if(me)return {ok:false,error:me};
  const seen=new Set();let objective=0;
  if(routes.filter(r=>r.length).length>k)return {ok:false,error:'Too many vehicles'};
  for(const r of routes){let q=0;for(const i of r){if(!Number.isInteger(i)||i<=0||i>=pts.length||seen.has(i))return {ok:false,error:'Duplicate or invalid stop'};seen.add(i);q+=pts[i].demand;}if(q>cap+1e-7)return {ok:false,error:'Vehicle capacity exceeded'};if(timing&&!evaluateTiming(r,timing))return {ok:false,error:'Route violates a customer time window or depot closing time'};objective+=routeDistance(r,pts,matrix);}
  if(seen.size!==pts.length-1)return {ok:false,error:'Unserved customer'};
  return {ok:true,objective};
}
export function inputError(pts,cap,k,matrix=null,timing=null){
  const me=matrixError(matrix,pts.length)||timingError(timing,pts.length);if(me)return me;
  if(pts.length<2)return 'Add at least one customer.';
  if(!(cap>0)||!Number.isFinite(cap)||!Number.isInteger(k)||k<1||k>60)return 'Set a positive capacity and 1–60 vehicles.';
  if(pts.some((p,i)=>!Number.isFinite(p.x)||!Number.isFinite(p.y)||(i>0&&(!Number.isFinite(p.demand)||p.demand<=0))))return 'Coordinates must be finite and customer demands positive.';
  if(pts.slice(1).some(p=>p.demand>cap))return 'A customer exceeds vehicle capacity.';
  if(pts.slice(1).reduce((a,p)=>a+p.demand,0)>cap*k+1e-7)return 'Total demand exceeds available fleet capacity.';
  return null;
}
export function seeded(seed=42){let a=seed>>>0;return ()=>{a=(a+0x6D2B79F5)>>>0;let t=Math.imul(a^(a>>>15),1|a);t^=t+Math.imul(t^(t>>>7),61|t);return ((t^(t>>>14))>>>0)/4294967296;};}
function initial(pts,cap,k,rng,matrix=null,deadline=Infinity,onBest=()=>{}){
  let best=null,bestCost=Infinity;
  for(let attempt=0;attempt<180&&(attempt===0||performance.now()<deadline);attempt++){
    let ids=pts.slice(1).map((_,i)=>i+1);
    if(attempt===0)ids.sort((a,b)=>pts[b].demand-pts[a].demand);
    else if(attempt%3===0)ids.sort((a,b)=>Math.atan2(pts[a].y-pts[0].y,pts[a].x-pts[0].x)-Math.atan2(pts[b].y-pts[0].y,pts[b].x-pts[0].x));
    else for(let i=ids.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
    const bins=Array.from({length:k},()=>[]),loads=Array(k).fill(0);let valid=true;
    for(const i of ids){let choices=[];for(let r=0;r<k;r++)if(loads[r]+pts[i].demand<=cap+1e-8)choices.push(r);
      if(!choices.length){valid=false;break;}
      choices.sort((a,b)=>loads[b]-loads[a]);const r=attempt%4===1?choices[Math.floor(rng()*choices.length)]:choices[0];
      let pos=0,cost=Infinity;for(let j=0;j<=bins[r].length;j++){const a=j?bins[r][j-1]:0,b=j<bins[r].length?bins[r][j]:0;
        const d=edgeCost(a,i,pts,matrix)+edgeCost(i,b,pts,matrix)-edgeCost(a,b,pts,matrix);if(d<cost){cost=d;pos=j;}}
      bins[r].splice(pos,0,i);loads[r]+=pts[i].demand;
    }
    if(valid){const cost=bins.reduce((a,r)=>a+routeDistance(r,pts,matrix),0);if(cost<bestCost){best=bins;bestCost=cost;onBest(best,bestCost);}}
  }
  return best;
}
function initialTimed(pts,cap,k,rng,matrix,timing,deadline,onBest){
  let best=null,bestCost=Infinity,attempt=0;
  const {windows}=timing;
  while(performance.now()<deadline&&(attempt<180||!best)){
    const ids=pts.slice(1).map((_,i)=>i+1),style=attempt%5;attempt++;
    if(style===0)ids.sort((a,b)=>windows[a].late-windows[b].late||windows[a].early-windows[b].early);
    else if(style===1)ids.sort((a,b)=>(windows[a].late-windows[a].early)-(windows[b].late-windows[b].early)||windows[a].late-windows[b].late);
    else if(style===2)ids.sort((a,b)=>windows[a].early-windows[b].early||windows[a].late-windows[b].late);
    else if(style===3)ids.sort((a,b)=>pts[b].demand-pts[a].demand);
    else for(let i=ids.length-1;i>0;i--){const j=Math.floor(rng()*(i+1));[ids[i],ids[j]]=[ids[j],ids[i]];}
    const bins=Array.from({length:k},()=>[]),loads=Array(k).fill(0);let valid=true;
    for(const i of ids){
      if(performance.now()>=deadline){valid=false;break;}
      let options=[],emptySeen=false;
      for(let r=0;r<k;r++){
        if(loads[r]+pts[i].demand>cap+1e-8)continue;
        if(!bins[r].length){if(emptySeen)continue;emptySeen=true;}
        for(let j=0;j<=bins[r].length;j++){
          const a=j?bins[r][j-1]:0,b=j<bins[r].length?bins[r][j]:0;
          const c=edgeCost(a,i,pts,matrix)+edgeCost(i,b,pts,matrix)-edgeCost(a,b,pts,matrix);
          const copy=bins[r].slice();copy.splice(j,0,i);
          if(evaluateTiming(copy,timing))options.push({r,j,c});
        }
      }
      if(!options.length){valid=false;break;}
      options.sort((a,b)=>a.c-b.c);
      const pick=attempt%3===0?options[Math.floor(rng()*Math.min(4,options.length))]:options[0];
      bins[pick.r].splice(pick.j,0,i);loads[pick.r]+=pts[i].demand;
    }
    if(valid){const cost=bins.reduce((a,r)=>a+routeDistance(r,pts,matrix),0);if(cost<bestCost-1e-7){best=bins;bestCost=cost;onBest(best,bestCost);}}
  }
  return best;
}
export function anneal(pts,cap,k,seconds,seed=42,progress=()=>{},matrix=null,timing=null){
  const start=performance.now(),budget=Math.max(1,seconds*1000),deadline=start+budget,rng=seeded(seed);
  let history=[],iterations=0;
  const onInitial=(candidate,objective)=>{
    const t=(performance.now()-start)/1000,clean=candidate.filter(r=>r.length);
    const check=validate(clean,pts,cap,k,matrix,timing);if(!check.ok)return;
    const initialCost=check.objective;history.push({t,cost:initialCost});
    progress({t,cost:initialCost,routes:clean,iterations:0,phase:'Constructing initial solution'});
  };
  const routes=timing?initialTimed(pts,cap,k,rng,matrix,timing,deadline,onInitial):initial(pts,cap,k,rng,matrix,deadline,onInitial);
  if(!routes)return {status:'No feasible solution found by SA',routes:null,runtime:(performance.now()-start)/1000,history:[]};
  let load=routes.map(r=>r.reduce((a,i)=>a+pts[i].demand,0)),cost=routes.reduce((a,r)=>a+routeDistance(r,pts,matrix),0),best=routes.map(r=>r.slice()),bestCost=cost,baseline=cost;
  const T0=Math.max(1,cost/Math.max(4,pts.length-1)*0.45);let last=performance.now();
  progress({t:(last-start)/1000,cost:bestCost,routes:best.filter(r=>r.length),baseline,iterations});
  while(performance.now()<deadline){
    iterations++;
    // Heartbeats also run during rejected/no-op moves, with no iteration ceiling.
    if((iterations&1023)===0&&performance.now()-last>=500){last=performance.now();progress({t:(last-start)/1000,cost:bestCost,baseline,iterations});}
    const a=Math.floor(rng()*k),b=Math.floor(rng()*k);if(!routes[a].length)continue;
    const beforeA=routes[a].slice(),beforeB=a===b?null:routes[b].slice(),old=routeDistance(beforeA,pts,matrix)+(a===b?0:routeDistance(beforeB,pts,matrix));
    const ia=Math.floor(rng()*beforeA.length),op=rng();let la=load[a],lb=load[b],changed=true;
    if(op<.48){const i=routes[a].splice(ia,1)[0];if(a!==b&&lb+pts[i].demand>cap+1e-8){routes[a]=beforeA;continue;}
      const j=Math.floor(rng()*(routes[b].length+1));routes[b].splice(j,0,i);if(a!==b){la-=pts[i].demand;lb+=pts[i].demand;}
    }else if(op<.80&&routes[b].length){const ib=Math.floor(rng()*routes[b].length),i=routes[a][ia],j=routes[b][ib];
      if(a!==b){la+=pts[j].demand-pts[i].demand;lb+=pts[i].demand-pts[j].demand;if(la>cap+1e-8||lb>cap+1e-8)continue;}
      routes[a][ia]=j;routes[b][ib]=i;
    }else if(a===b&&beforeA.length>1){const ib=Math.floor(rng()*beforeA.length),lo=Math.min(ia,ib),hi=Math.max(ia,ib);routes[a].splice(lo,hi-lo+1,...routes[a].slice(lo,hi+1).reverse());}
    else changed=false;
    if(!changed)continue;
    if(timing&&(!evaluateTiming(routes[a],timing)||(a!==b&&!evaluateTiming(routes[b],timing)))){routes[a]=beforeA;if(a!==b)routes[b]=beforeB;continue;}
    const delta=routeDistance(routes[a],pts,matrix)+(a===b?0:routeDistance(routes[b],pts,matrix))-old;
    const fraction=Math.min(1,(performance.now()-start)/budget),temp=T0*Math.pow(.003,fraction);
    if(delta<=0||rng()<Math.exp(-delta/Math.max(.0001,temp))){cost+=delta;load[a]=la;if(a!==b)load[b]=lb;
      if(cost<bestCost-1e-7){const candidate=routes.map(r=>r.slice()),check=validate(candidate.filter(r=>r.length),pts,cap,k,matrix,timing);if(check.ok&&check.objective<bestCost-1e-7){
        best=candidate;bestCost=check.objective;cost=bestCost;const t=(performance.now()-start)/1000;history.push({t,cost:bestCost});progress({t,cost:bestCost,routes:best.filter(r=>r.length),baseline,iterations});
      }}
    }else{routes[a]=beforeA;if(a!==b)routes[b]=beforeB;}
  }
  const clean=best.filter(r=>r.length),check=validate(clean,pts,cap,k,matrix,timing),runtime=(performance.now()-start)/1000;
  history.push({t:runtime,cost:check.objective});
  return {status:'Feasible heuristic · time limit',routes:clean,objective:check.objective,baseline,runtime,history,iterations,verified:check.ok};
}
const arc=(i,j)=>'x_'+i+'_'+j;
const loadName=i=>'u_'+i;
export function buildLP(pts,cap,k,matrix=null,timing=null){
  const n=pts.length;const arcs=[];for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(i!==j)arcs.push([i,j]);
  const lines=['Minimize',' obj: '+arcs.map(([i,j])=>edgeCost(i,j,pts,matrix).toFixed(9)+' '+arc(i,j)).join(' + '),'Subject To'];
  for(let i=1;i<n;i++){let incoming=[],outgoing=[];for(let j=0;j<n;j++)if(j!==i){incoming.push(arc(j,i));outgoing.push(arc(i,j));}
    lines.push(' in_'+i+': '+incoming.join(' + ')+' = 1',' out_'+i+': '+outgoing.join(' + ')+' = 1');}
  const out=pts.slice(1).map((_,i)=>arc(0,i+1));const into=pts.slice(1).map((_,i)=>arc(i+1,0));
  lines.push(' fleet: '+out.join(' + ')+' <= '+k,' depot_balance: '+out.join(' + ')+' - '+into.join(' - ')+' = 0');
  for(let i=1;i<n;i++)for(let j=1;j<n;j++)if(i!==j)lines.push(' load_'+i+'_'+j+': '+loadName(i)+' - '+loadName(j)+' + '+cap+' '+arc(i,j)+' <= '+(cap-pts[j].demand));
  const timeName=i=>'t_'+i;
  if(timing){
    const {travel,windows:w}=timing;
    for(let i=1;i<n;i++){
      const first=w[0].early+travel[0][i],m0=Math.max(0,first-w[i].early);
      lines.push(' depart_'+i+': '+timeName(i)+' - '+m0+' '+arc(0,i)+' >= '+(first-m0));
      const last=w[i].service+travel[i][0],mr=Math.max(0,w[i].late+last-w[0].late);
      lines.push(' return_'+i+': '+timeName(i)+' + '+mr+' '+arc(i,0)+' <= '+(w[0].late+mr-last));
      for(let j=1;j<n;j++)if(i!==j){
        const step=w[i].service+travel[i][j],m=Math.max(0,w[i].late+step-w[j].early);
        lines.push(' time_'+i+'_'+j+': '+timeName(i)+' - '+timeName(j)+' + '+m+' '+arc(i,j)+' <= '+(m-step));
      }
    }
  }
  lines.push('Bounds');for(let i=1;i<n;i++){
    lines.push(' '+pts[i].demand+' <= '+loadName(i)+' <= '+cap);
    if(timing)lines.push(' '+timing.windows[i].early+' <= '+timeName(i)+' <= '+timing.windows[i].late);
  }
  lines.push('Binary',...arcs.map(([i,j])=>' '+arc(i,j)),'End');return lines.join('\n');
}
export async function mip(pts,cap,k,seconds,seed=42,progress=()=>{},matrix=null,timing=null){
  const start=performance.now();const {default:loadHighs}=await import('./vendor/highs.mjs');
  const highs=await loadHighs();const model=highs.createModel({format:'lp',data:buildLP(pts,cap,k,matrix,timing)});
  const finiteBound=v=>Number.isFinite(Number(v))&&Math.abs(Number(v))<1e25?Number(v):null;
  const n=pts.length,idx=Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?-1:model.getColByName(arc(i,j))));
  let best=null,bestCost=Infinity,lowerBound=null,gap=null,history=[],last=0,nodes=null;
  const t=()=>(performance.now()-start)/1000;
  function extract(vals){
    if(!vals)return null;
    const chosen=(i,j)=>i!==j&&vals[idx[i][j]]>.5;
    const routes=[];
    for(let j=1;j<n;j++)if(chosen(0,j)){
      let r=[],prev=j,seen=new Set();
      while(prev!==0&&!seen.has(prev)){seen.add(prev);r.push(prev);let next=-1;for(let p=0;p<n;p++)if(chosen(prev,p)){next=p;break;}if(next<0)return null;prev=next;}
      if(prev!==0)return null;routes.push(r);
    }
    const v=validate(routes,pts,cap,k,matrix,timing);
    return v.ok?{routes,objective:v.objective}:null;
  }
  function updateBound(raw){
    const b=finiteBound(raw);if(b!==null&&(lowerBound===null||b>lowerBound))lowerBound=b;
    gap=best&&lowerBound!==null?Math.max(0,(bestCost-lowerBound)/Math.max(1e-9,Math.abs(bestCost))):null;
  }
  function report(data,incumbent){
    nodes=finiteBound(data.mip_node_count)??nodes;updateBound(data.mip_dual_bound);
    if(incumbent){
      const s=extract(data.mip_solution);
      if(s&&s.objective<bestCost-1e-7){
        best=s.routes;bestCost=s.objective;updateBound(data.mip_dual_bound);
        const now=t();history.push({t:now,cost:bestCost});last=performance.now();
        progress({t:now,cost:bestCost,routes:best,lowerBound,gap,nodes});
        return;
      }
    }
    if(performance.now()-last>=500){last=performance.now();progress({t:t(),cost:best?bestCost:null,lowerBound,gap,nodes});}
  }
  try{
    model.options.set({time_limit:Math.max(.05,seconds),mip_rel_gap:0,output_flag:false,random_seed:seed%2147483647});
    const cb=highs.constants.callbackType;
    model.run({[cb.mipImprovingSolution]:e=>report(e.data,true),[cb.mipSolution]:e=>report(e.data,true),[cb.mipInterrupt]:e=>report(e.data,false)});
    const code=model.getModelStatus(),status=Object.entries(highs.constants.modelStatus).find(([,v])=>v===code)?.[0]??String(code);
    const primal=Number(model.info.get('primal_solution_status'));
    const bd=finiteBound(model.info.get('mip_dual_bound'));if(bd!==null)lowerBound=bd;
    if(primal===2){
      const s=extract(model.getSolution().colValue);if(!s)throw new Error('Solver returned a route set that failed independent validation.');
      if(!best||s.objective<bestCost-1e-7){best=s.routes;bestCost=s.objective;}
    }
    gap=best&&lowerBound!==null?Math.max(0,(bestCost-lowerBound)/Math.max(1e-9,Math.abs(bestCost))):null;
    const runtime=t();if(best)history.push({t:runtime,cost:bestCost});
    if(status==='optimal'&&best)gap=0;
    return {status:status==='optimal'&&best?'Optimal':status==='infeasible'?'Infeasible':best?'Feasible · '+status:'No feasible solution · '+status,routes:best,objective:best?bestCost:null,lowerBound,gap,runtime,history,verified:!!best,engine:'HiGHS WASM',nodes};
  }finally{model.dispose();}
}
