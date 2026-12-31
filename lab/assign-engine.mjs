// Generalised assignment of jobs to people: each job gets one person, each
// person takes up to a set number of jobs, and blank pairs are not allowed.
// Solved exactly with the Hungarian method (shortest augmenting paths).
export const MAX_PEOPLE=30,MAX_JOBS=40;

// rows <= columns; returns the column chosen for each row at minimum cost.
export function hungarian(cost){
  const n=cost.length,m=n?cost[0].length:0,u=new Float64Array(n+1),v=new Float64Array(m+1),match=new Int32Array(m+1),way=new Int32Array(m+1);
  for(let i=1;i<=n;i++){
    match[0]=i;let j0=0;const min=new Float64Array(m+1).fill(Infinity),used=new Uint8Array(m+1);
    do{
      used[j0]=1;const i0=match[j0];let delta=Infinity,j1=0;
      for(let j=1;j<=m;j++)if(!used[j]){const c=cost[i0-1][j-1]-u[i0]-v[j];if(c<min[j]){min[j]=c;way[j]=j0;}if(min[j]<delta){delta=min[j];j1=j;}}
      for(let j=0;j<=m;j++)if(used[j]){u[match[j]]+=delta;v[j]-=delta;}else min[j]-=delta;
      j0=j1;
    }while(match[j0]!==0);
    do{const j1=way[j0];match[j0]=match[j1];j0=j1;}while(j0);
  }
  const out=Array(n).fill(-1);for(let j=1;j<=m;j++)if(match[j])out[match[j]-1]=j-1;return out;
}
// value[p][j] is a number or null. fixed[j] is a person who must do job j, or null.
// First covers as many jobs as possible, then optimises the total.
export function assign(value,limits,{maximize=false,fixed=[]}={}){
  const P=value.length,J=P?value[0].length:0,all=value.flat().filter(x=>x!==null),hi=Math.max(0,...all),lo=Math.min(0,...all);
  const cost=x=>maximize?hi-x:x-lo,uncovered=(hi-lo+1)*(J+1),never=uncovered*(J+2);
  const slots=[];limits.forEach((k,p)=>{for(let s=0;s<Math.min(k,J);s++)slots.push(p);});
  const rows=Array.from({length:J},(_,j)=>[
    ...slots.map(p=>value[p][j]===null||(fixed[j]!=null&&fixed[j]!==p)?never:cost(value[p][j])),
    ...Array.from({length:J},(_,k)=>k===j?uncovered*(fixed[j]!=null?1.5:1):never)]);
  return hungarian(rows).map(c=>c>=0&&c<slots.length?slots[c]:-1);
}
// Baseline: take jobs in listed order and give each to the best person still free.
export function oneByOne(value,limits,maximize=false){
  const left=limits.slice(),J=value[0]?.length??0,plan=[];
  for(let j=0;j<J;j++){
    let best=-1;value.forEach((row,p)=>{if(row[j]!==null&&left[p]>0&&(best<0||(maximize?row[j]>value[best][j]:row[j]<value[best][j])))best=p;});
    if(best>=0)left[best]--;plan.push(best);
  }
  return plan;
}
export const summary=(plan,value)=>({covered:plan.filter(p=>p>=0).length,total:Math.round(plan.reduce((s,p,j)=>p<0?s:s+value[p][j],0)*100)/100});
