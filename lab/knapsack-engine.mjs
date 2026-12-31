// 0/1 knapsack: whole-number weights, each item packed at most once.
export const MAX_ITEMS=24,MAX_WEIGHT=60;
const sum=(ids,items,key)=>ids.reduce((s,i)=>s+items[i][key],0);
export const total=(ids,items)=>({weight:sum(ids,items,'weight'),value:sum(ids,items,'value')});
export const byRatio=items=>items.map((_,i)=>i).sort((a,b)=>items[b].value/items[b].weight-items[a].value/items[a].weight||items[b].value-items[a].value||a-b);

export function itemError(items){
  if(!items.length)return 'Add at least one item.';
  if(items.length>MAX_ITEMS)return 'This tool supports up to '+MAX_ITEMS+' items.';
  if(items.some(t=>!Number.isInteger(t.weight)||t.weight<1||t.weight>MAX_WEIGHT))return 'Weights must be whole numbers from 1 to '+MAX_WEIGHT+'.';
  if(items.some(t=>!Number.isFinite(t.value)||t.value<0||t.value>1e6))return 'Values must be zero or more.';
  return null;
}
// Take items in order of value per kilogram whenever they still fit.
export function greedy(items,cap,onStep=()=>{}){
  const chosen=[];let left=cap;
  for(const i of byRatio(items)){
    const fits=items[i].weight<=left;if(fits){chosen.push(i);left-=items[i].weight;}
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
export function dynamic(items,cap,onStep=()=>{}){
  const best=table(items,cap);
  items.forEach((_,k)=>{const {chosen}=traceback(best,items,cap,k+1);onStep({chosen,at:k,kind:chosen.includes(k)?'take':'skip',row:k+1,value:best[k+1][cap]});});
  const {chosen}=traceback(best,items,cap);
  return {chosen,...total(chosen,items),cells:items.length*(cap+1)};
}
// Fill by ratio and split the first item that does not fit: an upper bound.
export function splitBound(items,cap,order=byRatio(items),from=0,value=0){
  let left=cap;
  for(let k=from;k<order.length;k++){const t=items[order[k]];if(t.weight<=left){left-=t.weight;value+=t.value;}else return value+t.value*left/t.weight;}
  return value;
}
export function branchBound(items,cap,onStep=()=>{}){
  const order=byRatio(items);let best=-1,bestSet=[],nodes=0;
  (function visit(k,left,value,chosen){
    nodes++;const bound=splitBound(items,left,order,k,value);
    if(bound<=best+1e-9){onStep({chosen,at:order[k-1]??null,kind:'prune',bound,best});return;}
    if(k===order.length){best=value;bestSet=chosen;onStep({chosen,at:order[k-1],kind:'best',bound,best});return;}
    const i=order[k];
    if(items[i].weight<=left){onStep({chosen:[...chosen,i],at:i,kind:'take',bound,best});visit(k+1,left-items[i].weight,value+items[i].value,[...chosen,i]);}
    onStep({chosen,at:i,kind:'leave',bound,best});visit(k+1,left,value,chosen);
  })(0,cap,0,[]);
  return {chosen:bestSet,...total(bestSet,items),nodes};
}
