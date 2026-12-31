/* 3D loading. x runs from the front wall to the rear door, y across, z up.
   Boxes are placed one at a time in the order they would be loaded. Each is
   lowered onto the floor or the boxes below it, so nothing overlaps or floats. */
export const MAX_BOXES=400,MAX_TYPES=40,SUPPORT=.75;
const EPS=1e-6;

export function loadError(space,types){
  if([space.l,space.w,space.h,space.max].some(v=>!Number.isFinite(v)||v<=0))return 'Enter a length, width, height and weight limit above zero.';
  if(types.some(t=>[t.l,t.w,t.h].some(v=>!Number.isFinite(v)||v<=0)||!Number.isFinite(t.weight)||t.weight<0))return 'Box sizes must be above zero and weights zero or more.';
  if(types.some(t=>!Number.isInteger(t.qty)||t.qty<0))return 'Quantities must be whole numbers.';
  if(types.reduce((s,t)=>s+t.qty,0)>MAX_BOXES)return 'This tool plans up to '+MAX_BOXES+' boxes at a time.';
  return null;
}
// Allowed ways to turn a box. "Upright" boxes may only spin on the floor.
export function turns(t){
  const all=t.upright?[[t.l,t.w,t.h],[t.w,t.l,t.h]]:[[t.l,t.w,t.h],[t.w,t.l,t.h],[t.l,t.h,t.w],[t.h,t.l,t.w],[t.w,t.h,t.l],[t.h,t.w,t.l]];
  return all.filter((a,i)=>all.findIndex(b=>b.every((v,k)=>v===a[k]))===i);
}
export const fits=(t,s)=>t.weight<=s.max+EPS&&turns(t).some(([l,w,h])=>l<=s.l+EPS&&w<=s.w+EPS&&h<=s.h+EPS);
const volume=t=>t.l*t.w*t.h;

// Best position for one box, or null. style = scoring weights.
function place(load,type,index,space,options,style){
  if(load.weight+type.weight>space.max+EPS)return null;
  const B=load.boxes;let best=null,score=Infinity;
  for(const [l,w,h] of options){
    if(l>space.l+EPS||w>space.w+EPS||h>space.h+EPS)continue;
    for(const [x,y0] of load.spots)for(const y of y0===0?[0,space.w-w]:[y0,y0-w]){
      if(y<-EPS||x+l>space.l+EPS||y+w>space.w+EPS)continue;
      if(x+l*style.x>score+EPS&&style.simple)continue;
      let z=0;
      for(const b of B)if(b.x<x+l-EPS&&b.x+b.l>x+EPS&&b.y<y+w-EPS&&b.y+b.w>y+EPS&&b.z+b.h>z)z=b.z+b.h;
      if(z+h>space.h+EPS)continue;
      const s=(x+l)*style.x+z*style.z+y*style.y;if(s>=score-EPS)continue;
      if(z>0){
        let area=0,ok=true;
        for(const b of B)if(Math.abs(b.z+b.h-z)<EPS){
          const dx=Math.min(b.x+b.l,x+l)-Math.max(b.x,x),dy=Math.min(b.y+b.w,y+w)-Math.max(b.y,y);
          if(dx>EPS&&dy>EPS){if(b.noStack){ok=false;break;}area+=dx*dy;}
        }
        if(!ok||area<SUPPORT*l*w-EPS)continue;
      }
      // Through the rear door: nothing already loaded may stand in the way.
      if(space.rear&&B.some(b=>b.x+EPS>=x+l&&b.y<y+w-EPS&&b.y+b.w>y+EPS&&b.z<z+h-EPS&&b.z+b.h>z+EPS))continue;
      score=s;best={type:index,x,y:Math.abs(y)<EPS?0:y,z,l,w,h,weight:type.weight,noStack:!!type.noStack,stop:type.stop??1};
    }
  }
  return best;
}
const addSpots=(load,b)=>{for(const p of [[b.x,b.y],[b.x+b.l,b.y],[b.x,b.y+b.w],[b.x+b.l,0],[b.x+b.l,b.y+b.w],[0,b.y+b.w]])if(!load.spots.some(q=>Math.abs(q[0]-p[0])<EPS&&Math.abs(q[1]-p[1])<EPS))load.spots.push(p);};

// sequence: [[typeIndex,count],…]. Fills the first vehicle, then the next.
function build(sequence,types,space,prefs,style,limit=Infinity){
  let rest=sequence.map(s=>s.slice());const loads=[];
  while(rest.some(s=>s[1]>0)){
    if(loads.length>=limit)return null;
    const load={boxes:[],spots:[[0,0]],weight:0};
    for(const s of rest)while(s[1]>0){
      const t=types[s[0]],b=place(load,t,s[0],space,prefs[s[0]],style);if(!b)break;
      load.boxes.push(b);load.weight+=t.weight;addSpots(load,b);s[1]--;
    }
    if(!load.boxes.length)return null;
    loads.push(load);
  }
  return loads;
}
const reach=load=>Math.max(...load.boxes.map(b=>b.x+b.l)),filled=load=>load.boxes.reduce((s,b)=>s+b.l*b.w*b.h,0);
// Fewest vehicles first, then the emptiest last vehicle, then the shortest load.
const rate=(loads,space)=>loads.length*10+3*filled(loads.at(-1))/(space.l*space.w*space.h)+reach(loads.at(-1))/space.l;

export function lowerBound(types,space){
  const some=types.filter(t=>t.qty>0);if(!some.length)return 0;
  const v=some.reduce((s,t)=>s+t.qty*volume(t),0)/(space.l*space.w*space.h),w=some.reduce((s,t)=>s+t.qty*t.weight,0)/space.max;
  // Boxes longer than half the space in every direction can never share a vehicle.
  const big=some.filter(t=>Math.min(t.l,t.w,t.h)>Math.max(space.l,space.w,space.h)/2).reduce((s,t)=>s+t.qty,0);
  return Math.max(1,Math.ceil(v-1e-9),Math.ceil(w-1e-9),big);
}
export function planLoad(types,space,{seconds=3,rng=Math.random,byStop=false,onBest=()=>{}}={}){
  const t0=performance.now(),end=t0+seconds*1000,skipped=[],use=[];
  types.forEach((t,i)=>{if(t.qty>0)(fits(t,space)?use:skipped).push(i);});
  if(!use.length)return {loads:[],skipped,tries:0};
  // Last stop goes in first, so nothing has to be moved at an earlier stop.
  const inOrder=seq=>byStop?seq.map((s,i)=>[s,i]).sort((a,b)=>types[b[0][0]].stop-types[a[0][0]].stop||a[1]-b[1]).map(a=>a[0]):seq;
  const all=types.map(turns),plain={x:1,z:.02,y:.001},starts=[(a,b)=>volume(types[b])-volume(types[a]),(a,b)=>types[b].h-types[a].h||volume(types[b])-volume(types[a]),(a,b)=>types[b].l*types[b].w-types[a].l*types[a].w,(a,b)=>types[b].weight-types[a].weight];
  let best=null,bestScore=Infinity,now=null,nowScore=Infinity,tries=0;
  const attempt=c=>{tries++;const loads=build(inOrder(c.seq),types,space,c.prefs,c.style);return loads&&{loads,score:rate(loads,space)};};
  const keep=(c,r)=>{if(r.score<bestScore-1e-9){best=r.loads;bestScore=r.score;onBest({loads:best.map(l=>({boxes:l.boxes,weight:l.weight})),skipped,tries});}};
  for(const cmp of starts)for(const style of [plain,{x:1,z:.6,y:.01}]){
    const c={seq:use.slice().sort(cmp).map(i=>[i,types[i].qty]),prefs:all.slice(),style:{...style}},r=attempt(c);
    if(r){keep(c,r);if(r.score<nowScore){now=c;nowScore=r.score;}}
    if(performance.now()>end)break;
  }
  while(performance.now()<end&&now){
    const c={seq:now.seq.map(s=>s.slice()),prefs:now.prefs.slice(),style:{...now.style}},op=rng(),a=Math.floor(rng()*c.seq.length),b=Math.floor(rng()*c.seq.length);
    if(op<.35&&a!==b)[c.seq[a],c.seq[b]]=[c.seq[b],c.seq[a]];
    else if(op<.55&&c.seq[a][1]>1&&c.seq.length<use.length*3+6){const k=1+Math.floor(rng()*(c.seq[a][1]-1)),part=[c.seq[a][0],k];c.seq[a][1]-=k;c.seq.splice(Math.floor(rng()*(c.seq.length+1)),0,part);}
    else if(op<.8){const i=c.seq[a][0],o=all[i];c.prefs[i]=c.prefs[i].length>1?[o[Math.floor(rng()*o.length)]]:o;if(!c.prefs[i].some(([l,w,h])=>l<=space.l+EPS&&w<=space.w+EPS&&h<=space.h+EPS))c.prefs[i]=o;}
    else if(op<.92){c.style={x:1,z:rng()<.5?rng()*.1:rng()*1.5,y:(rng()-.3)*.1};}
    else{const moved=c.seq.splice(a,1)[0];c.seq.splice(Math.floor(rng()*(c.seq.length+1)),0,moved);}
    c.seq=c.seq.reduce((out,s)=>{const last=out.at(-1);if(last&&last[0]===s[0])last[1]+=s[1];else out.push(s);return out;},[]);
    const r=attempt(c);if(!r)continue;keep(c,r);
    const temp=.25*Math.pow(.01,(performance.now()-t0)/(seconds*1000));
    if(r.score<=nowScore||rng()<Math.exp((nowScore-r.score)/temp)){now=c;nowScore=r.score;}
  }
  return {loads:best.map(l=>({boxes:l.boxes,weight:l.weight})),skipped,tries};
}
// Independent check of a finished plan. Returns an error message or null.
export function checkPlan(plan,types,space,byStop=false){
  const count=types.map(()=>0),over=(a,la,b,lb)=>a<b+lb-EPS&&b<a+la-EPS;
  for(const load of plan.loads){
    let weight=0;
    for(let i=0;i<load.boxes.length;i++){
      const a=load.boxes[i],t=types[a.type];count[a.type]++;weight+=t.weight;
      if(a.x<-EPS||a.y<-EPS||a.z<-EPS||a.x+a.l>space.l+1e-5||a.y+a.w>space.w+1e-5||a.z+a.h>space.h+1e-5)return 'A box is outside the vehicle';
      if(!turns(t).some(o=>o[0]===a.l&&o[1]===a.w&&o[2]===a.h))return 'A box is turned in a way that is not allowed';
      let area=0;
      for(let j=0;j<load.boxes.length;j++)if(j!==i){
        const b=load.boxes[j],xy=over(a.x,a.l,b.x,b.l)&&over(a.y,a.w,b.y,b.w);
        if(xy&&over(a.z,a.h,b.z,b.h))return 'Two boxes overlap';
        if(xy&&Math.abs(b.z+b.h-a.z)<EPS){if(types[b.type].noStack)return 'A box is on top of one that must stay clear';if(j>i)return 'A box is loaded before its support';area+=(Math.min(a.x+a.l,b.x+b.l)-Math.max(a.x,b.x))*(Math.min(a.y+a.w,b.y+b.w)-Math.max(a.y,b.y));}
        if(j<i&&space.rear&&b.x+EPS>=a.x+a.l&&over(a.y,a.w,b.y,b.w)&&over(a.z,a.h,b.z,b.h))return 'A box cannot reach its place from the rear door';
        if(j<i&&byStop&&types[b.type].stop<t.stop)return 'An earlier stop is loaded behind a later one';
      }
      if(a.z>EPS&&area<SUPPORT*a.l*a.w-1e-5)return 'A box is not supported';
    }
    if(weight>space.max+1e-5)return 'A vehicle is overweight';
  }
  return types.every((t,i)=>count[i]===(plan.skipped.includes(i)?0:t.qty))?null:'Some boxes are missing';
}
// What you get by loading boxes in the listed order, without searching.
export function listedOrder(types,space,byStop=false){
  const use=types.map((t,i)=>i).filter(i=>types[i].qty>0&&fits(types[i],space));if(!use.length)return [];
  const seq=(byStop?use.slice().sort((a,b)=>types[b].stop-types[a].stop||a-b):use).map(i=>[i,types[i].qty]);
  const asGiven=types.map(t=>{const all=turns(t),first=all[0];return first[0]<=space.l+EPS&&first[1]<=space.w+EPS&&first[2]<=space.h+EPS?[first]:all;});
  return build(seq,types,space,asGiven,{x:1,z:.02,y:.001})??[];
}
export const loadLength=load=>load.boxes.length?reach(load):0;
export const loadVolume=filled;
