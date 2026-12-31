// TSP / TSPTW methods. Annealing, validation, schedules and the time-window
// MILP are reused from BassRouting: a TSP is a VRP with one vehicle and no
// binding capacity.
import {anneal,mip,validate,routeDistance,edgeCost,matrixError,timingError} from '../routeopt/engine.mjs';

export const MAX_CUSTOMERS=60;
const unit=pts=>pts.map((p,i)=>({x:p.x,y:p.y,demand:i?1:0}));
export const tourCost=(tour,pts,matrix=null)=>routeDistance(tour,pts,matrix);

export function tspError(pts,matrix=null,timing=null){
  if(pts.length<4)return 'Add at least three stops besides the start.';
  if(pts.length-1>MAX_CUSTOMERS)return 'This tool supports up to '+MAX_CUSTOMERS+' stops.';
  if(pts.some(p=>!Number.isFinite(p.x)||!Number.isFinite(p.y)))return 'Every stop needs valid coordinates.';
  return matrixError(matrix,pts.length)||timingError(timing,pts.length);
}
export function checkTour(tour,pts,matrix=null,timing=null){
  return validate([tour],unit(pts),pts.length,1,matrix,timing);
}
// Schedule that keeps going after a missed window, so lateness can be measured.
export function looseSchedule(tour,timing){
  const {travel,windows:w}=timing;let time=w[0].early,prev=0,late=0;const stops=[];
  for(const j of tour){
    const arrival=time+travel[prev][j],start=Math.max(arrival,w[j].early),over=Math.max(0,start-w[j].late);
    late+=over;time=start+w[j].service;stops.push({id:j,arrival,start,departure:time,late:over});prev=j;
  }
  const back=time+travel[prev][0],over=Math.max(0,back-w[0].late);
  return {stops,returnTime:back,returnLate:over,late:late+over};
}
const better=(a,b)=>a.late<b.late-1e-7||(a.late<b.late+1e-7&&a.cost<b.cost-1e-7);

// Best-improvement 2-opt + or-opt. Total lateness is reduced first, then cost.
export function localSearch(pts,start,matrix=null,timing=null,onStep=()=>{},deadline=Infinity){
  const score=t=>({cost:tourCost(t,pts,matrix),late:timing?looseSchedule(t,timing).late:0});
  let tour=start.slice(),now=score(tour),steps=0;const n=tour.length;
  onStep({tour,...now,move:'Stops in listed order'});
  while(performance.now()<deadline){
    let best=null,bestScore=now,move='';
    const consider=(t,name)=>{const s=score(t);if(better(s,bestScore)){best=t;bestScore=s;move=name;}};
    for(let i=0;i<n-1;i++)for(let j=i+1;j<n;j++)
      consider([...tour.slice(0,i),...tour.slice(i,j+1).reverse(),...tour.slice(j+1)],'2-opt: reversed '+(j-i+1)+' stops');
    for(let len=1;len<=Math.min(3,n-1);len++)for(let i=0;i+len<=n;i++){
      const seg=tour.slice(i,i+len),rest=[...tour.slice(0,i),...tour.slice(i+len)];
      for(let p=0;p<=rest.length;p++)if(p!==i){
        const name='Or-opt: moved '+len+(len>1?' stops':' stop');
        consider([...rest.slice(0,p),...seg,...rest.slice(p)],name);
        if(len>1)consider([...rest.slice(0,p),...seg.slice().reverse(),...rest.slice(p)],name);
      }
    }
    if(!best)break;
    tour=best;now=bestScore;steps++;onStep({tour,...now,move});
  }
  return {tour,...now,steps};
}
export function solveLocal(pts,seconds,seed,progress,matrix,timing){
  const t0=performance.now(),r=localSearch(pts,pts.slice(1).map((_,i)=>i+1),matrix,timing,
    f=>progress({cycles:[[0,...f.tour]],cost:f.cost,late:f.late,note:f.move}),t0+seconds*1000);
  const ok=checkTour(r.tour,pts,matrix,timing).ok;
  return {tour:r.tour,cost:r.cost,late:r.late,feasible:ok,runtime:(performance.now()-t0)/1000,lowerBound:null,
    status:ok?'Local optimum after '+r.steps+' moves':'Stuck: some time windows are still missed'};
}
export function solveAnneal(pts,seconds,seed,progress,matrix,timing){
  const r=anneal(unit(pts),pts.length,1,seconds,seed,p=>{
    if(p.routes)progress({cycles:[[0,...p.routes[0]]],cost:p.cost,late:0,note:'New best tour'});
  },matrix,timing);
  if(!r.routes)return {tour:null,feasible:false,runtime:r.runtime,lowerBound:null,status:'No tour meeting every time window was found'};
  return {tour:r.routes[0],cost:r.objective,late:0,feasible:r.verified,runtime:r.runtime,lowerBound:null,status:'Best tour found in the time limit'};
}

/* Exact TSP: solve the assignment/2-matching relaxation, find disconnected
   loops, add one subtour elimination cut per loop, repeat until one tour is left.
   Every relaxation optimum is a valid lower bound. */
export function buildTourLP(pts,matrix,cuts){
  const n=pts.length,directed=!!matrix,vars=[],name=(i,j)=>'x_'+i+'_'+j;
  for(let i=0;i<n;i++)for(let j=directed?0:i+1;j<n;j++)if(i!==j)vars.push([i,j]);
  const sum=f=>vars.filter(f).map(([i,j])=>name(i,j)).join(' + ');
  const lines=['Minimize',' obj: '+vars.map(([i,j])=>edgeCost(i,j,pts,matrix).toFixed(9)+' '+name(i,j)).join(' + '),'Subject To'];
  for(let v=0;v<n;v++){
    if(directed)lines.push(' out_'+v+': '+sum(([i])=>i===v)+' = 1',' in_'+v+': '+sum(([,j])=>j===v)+' = 1');
    else lines.push(' deg_'+v+': '+sum(([i,j])=>i===v||j===v)+' = 2');
  }
  if(directed)for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)lines.push(' pair_'+i+'_'+j+': '+name(i,j)+' + '+name(j,i)+' <= 1');
  cuts.forEach((S,c)=>{const s=new Set(S);lines.push(' cut_'+c+': '+sum(([i,j])=>s.has(i)&&s.has(j))+' <= '+(s.size-1));});
  lines.push('Binary',...vars.map(([i,j])=>' '+name(i,j)),'End');
  return {lp:lines.join('\n'),vars,name,directed};
}
export function loops(n,edges,directed){
  const adj=Array.from({length:n},()=>[]);for(const [i,j] of edges){adj[i].push(j);if(!directed)adj[j].push(i);}
  const seen=new Set(),out=[];
  for(let s=0;s<n;s++)if(!seen.has(s)){const c=[];let v=s;while(v!==undefined&&!seen.has(v)){seen.add(v);c.push(v);v=adj[v].find(u=>!seen.has(u));}out.push(c);}
  return out;
}
async function exactTour(pts,seconds,seed,progress,matrix){
  const t0=performance.now(),deadline=t0+seconds*1000,n=pts.length,cuts=[];
  const {default:load}=await import('../routeopt/vendor/highs.mjs'),highs=await load();
  const warm=localSearch(pts,pts.slice(1).map((_,i)=>i+1),matrix,null,()=>{},deadline);
  let lowerBound=null,rounds=0;
  const done=(tour,cost,optimal)=>({tour,cost,late:0,feasible:true,runtime:(performance.now()-t0)/1000,lowerBound:optimal?cost:lowerBound,
    status:optimal?'Proven optimal after '+rounds+(rounds===1?' round':' rounds'):'Time limit: best tour found so far'});
  while(true){
    const left=(deadline-performance.now())/1000;if(left<=.05)return done(warm.tour,warm.cost,false);
    const {lp,vars,name,directed}=buildTourLP(pts,matrix,cuts),model=highs.createModel({format:'lp',data:lp});
    let edges,bound;
    try{
      model.options.set({time_limit:left,mip_rel_gap:0,output_flag:false,random_seed:seed%2147483647});model.run();
      const optimal=model.getModelStatus()===highs.constants.modelStatus.optimal;
      bound=Number(model.info.get('mip_dual_bound'));
      if(Number.isFinite(bound)&&Math.abs(bound)<1e25)lowerBound=Math.max(lowerBound??0,bound);
      if(!optimal)return done(warm.tour,warm.cost,false);
      const x=model.getSolution().colValue;edges=vars.filter(([i,j])=>x[model.getColByName(name(i,j))]>.5);
    }finally{model.dispose();}
    rounds++;
    const cycles=loops(n,edges,directed),cost=edges.reduce((s,[i,j])=>s+edgeCost(i,j,pts,matrix),0);
    progress({cycles,cost,late:0,relaxed:cycles.length>1,note:cycles.length>1?cycles.length+' separate loops: add a cut for each':'One loop: this is the shortest tour'});
    if(cycles.length===1){
      const tour=cycles[0].slice(1),v=checkTour(tour,pts,matrix,null);if(!v.ok)throw Error(v.error);
      return done(tour,v.objective,true);
    }
    cuts.push(...cycles);
  }
}
async function exactTimed(pts,seconds,seed,progress,matrix,timing){
  const t0=performance.now(),runtime=()=>(performance.now()-t0)/1000;
  // Dropping the windows gives a relaxation: its optimum is a valid lower bound,
  // and if that tour happens to meet every window it is already optimal.
  const free=await exactTour(pts,Math.max(.2,seconds*.25),seed,()=>{},matrix),floor=free.lowerBound??0;
  let best=null,cost=Infinity;
  const keep=tour=>{const v=checkTour(tour,pts,matrix,timing);if(v.ok&&v.objective<cost-1e-7){best=tour;cost=v.objective;progress({cycles:[[0,...tour]],cost,late:0,note:'New best tour'});}};
  if(free.tour){keep(free.tour);keep(free.tour.slice().reverse());}
  if(best&&cost<=floor+1e-6)return {tour:best,cost,late:0,feasible:true,runtime:runtime(),lowerBound:cost,status:'Proven optimal'};
  const warm=anneal(unit(pts),pts.length,1,Math.min(1.5,seconds*.1),seed,()=>{},matrix,timing);
  if(warm.routes)keep(warm.routes[0]);
  const r=await mip(unit(pts),pts.length-1,1,Math.max(.2,seconds-runtime()),seed,p=>{if(p.routes)keep(p.routes[0]);},matrix,timing);
  if(r.routes)keep(r.routes[0]);
  if(!best)return {tour:null,feasible:false,runtime:runtime(),lowerBound:null,
    status:r.status==='Infeasible'?'Proven impossible: no tour meets every time window':'No tour found in the time limit'};
  const optimal=r.status==='Optimal';
  return {tour:best,cost,late:0,feasible:true,runtime:runtime(),lowerBound:optimal?cost:Math.min(cost,Math.max(floor,r.lowerBound??0)),
    status:optimal?'Proven optimal':'Time limit: best tour found so far'};
}
export const solveExact=(pts,seconds,seed,progress,matrix,timing)=>
  timing?exactTimed(pts,seconds,seed,progress,matrix,timing):exactTour(pts,seconds,seed,progress,matrix);

// Sample windows built around a deliberately imperfect tour. At least one tour
// always fits, and the windows usually force a detour from the shortest one.
export function sampleWindows(pts,travel,rng,service=5,open=480){
  const all=pts.map(()=>({early:open,late:1439,service}));all[0].service=0;
  const ref=localSearch(pts,pts.slice(1).map((_,i)=>i+1),travel).tour;
  for(let k=0;k<Math.max(2,Math.round(ref.length/7));k++){const [v]=ref.splice(Math.floor(rng()*ref.length),1);ref.splice(Math.floor(rng()*(ref.length+1)),0,v);}
  const s=looseSchedule(ref,{travel,windows:all}),close=Math.min(1439,Math.max(1020,Math.ceil((s.returnTime+20)/30)*30));
  for(const w of all)w.late=close;
  for(const stop of s.stops)if(rng()<.5){
    all[stop.id].early=Math.max(open,Math.floor((stop.start-10-rng()*30)/5)*5);
    all[stop.id].late=Math.min(close,Math.ceil((stop.start+15+rng()*30)/5)*5);
  }
  return all;
}
