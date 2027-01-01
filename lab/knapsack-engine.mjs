// 0/1 knapsack: each item packed at most once. Weights may have two decimals.
export const MAX_ITEMS=60,MAX_WEIGHT=1e7,MAX_CELLS=2e7,MAX_NODES=1e6;
const EPS=1e-7;
export const validWeight=w=>Number.isFinite(w)&&w>0&&w<=MAX_WEIGHT&&Math.abs(w*100-Math.round(w*100))<1e-6;
// Smallest whole-number scale for the weights and capacity (1, 10 or 100).
export const scaleOf=(items,cap)=>[1,10,100].find(k=>[cap,...items.map(t=>t.weight)].every(w=>Math.abs(w*k-Math.round(w*k))<1e-6))??100;
const sum=(ids,items,key)=>Math.round(ids.reduce((s,i)=>s+items[i][key],0)*100)/100;
export const total=(ids,items)=>({weight:sum(ids,items,'weight'),value:sum(ids,items,'value')});
export const byRatio=items=>items.map((_,i)=>i).sort((a,b)=>items[b].value/items[b].weight-items[a].value/items[a].weight||items[b].value-items[a].value||a-b);

export function itemError(items){
  if(items.length>MAX_ITEMS)return 'This tool supports up to '+MAX_ITEMS+' items.';
  if(items.some(t=>!validWeight(t.weight)))return 'Costs or weights must be above zero, with at most two decimals.';
  if(items.some(t=>!Number.isFinite(t.value)||t.value<0||t.value>1e9))return 'Values must be zero or more.';
  return null;
}
// Take items in order of value per kilogram whenever they still fit.
export function greedy(items,cap,onStep=()=>{}){
  const chosen=[];let left=cap;
  for(const i of byRatio(items)){
    const fits=items[i].weight<=left+EPS;if(fits){chosen.push(i);left-=items[i].weight;}
    onStep({chosen:chosen.slice(),at:i,kind:fits?'take':'skip',left});
  }
  return {chosen,...total(chosen,items)};
}
// best[k][c] = most value from the first k items with capacity c.
export function table(items,cap){
  const best=[new Float64Array(cap+1)];
  items.forEach((t,k)=>{const prev=best[k],row=prev.slice();for(let c=t.weight;c<=cap;c++)row[c]=Math.max(prev[c],prev[c-t.weight]+t.value);best.push(row);});
  return best;
}
export function traceback(best,items,cap,k=items.length){
  const chosen=[],path=[[k,cap]];let c=cap;
  for(;k>0;k--){if(best[k][c]>best[k-1][c]+1e-9){chosen.push(k-1);c-=items[k-1].weight;}path.push([k-1,c]);}
  return {chosen:chosen.reverse(),path};
}
// Returns null when the table would be too large for a browser.
export function dynamic(items,cap,onStep=()=>{}){
  const k=scaleOf(items,cap),all=sum(items.map((_,i)=>i),items,'weight'),room=Math.min(Math.round(cap*k),Math.round(all*k)),cells=items.length*(room+1);
  if(cells>MAX_CELLS)return null;
  const whole=items.map(t=>({value:t.value,weight:Math.round(t.weight*k)})),best=table(whole,room);
  items.forEach((_,n)=>{const {chosen}=traceback(best,whole,room,n+1);onStep({chosen,at:n,kind:chosen.includes(n)?'take':'skip',row:n+1,value:best[n+1][room]});});
  const {chosen}=traceback(best,whole,room);
  return {chosen,...total(chosen,items),cells,proven:true};
}
// Fill by ratio and split the first item that does not fit: an upper bound.
export function splitBound(items,cap,order=byRatio(items),from=0,value=0){
  let left=cap;
  for(let k=from;k<order.length;k++){const t=items[order[k]];if(t.weight<=left+EPS){left-=t.weight;value+=t.value;}else return value+t.value*left/t.weight;}
  return value;
}
export function branchBound(items,cap,onStep=()=>{}){
  const order=byRatio(items);let nodes=0;const start=greedy(items,cap);let best=start.value,bestSet=start.chosen;
  (function visit(k,left,value,chosen){
    if(nodes>=MAX_NODES)return;nodes++;const bound=splitBound(items,left,order,k,value);
    if(bound<=best+1e-9){onStep({chosen,at:order[k-1]??null,kind:'prune',bound,best});return;}
    if(k===order.length){best=value;bestSet=chosen;onStep({chosen,at:order[k-1],kind:'best',bound,best});return;}
    const i=order[k];
    if(items[i].weight<=left+EPS){onStep({chosen:[...chosen,i],at:i,kind:'take',bound,best});visit(k+1,left-items[i].weight,value+items[i].value,[...chosen,i]);}
    onStep({chosen,at:i,kind:'leave',bound,best});visit(k+1,left,value,chosen);
  })(0,cap,0,[]);
  return {chosen:bestSet,...total(bestSet,items),nodes,proven:nodes<MAX_NODES};
}
