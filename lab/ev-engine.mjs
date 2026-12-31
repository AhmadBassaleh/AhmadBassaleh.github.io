// Electric fleet routing with time windows, load limits and partial charging.
// Node 0 is the depot, then the stops, then the chargers.
export const MAX_STOPS=24,MAX_CHARGERS=12,PLUG_MIN=5,FAST_LIMIT=.8;
const EPS=1e-6;

export function evError(p){
  const n=p.stops.length,size=1+n+p.chargers.length;
  if(!n)return 'Add at least one stop.';
  if(n>MAX_STOPS)return 'This tool supports up to '+MAX_STOPS+' stops.';
  if(p.chargers.length>MAX_CHARGERS)return 'This tool supports up to '+MAX_CHARGERS+' chargers.';
  for(const m of [p.miles,p.minutes])if(m?.length!==size||m.some(r=>r.length!==size||r.some(v=>!Number.isFinite(v)||v<0)))return 'The road distances are incomplete.';
  if(!(p.vans>=1&&p.battery>0&&p.perMile>0&&p.vanKw>0&&p.capacity>0&&p.reserve>=0&&p.reserve<p.battery*FAST_LIMIT))return 'Check the van settings: every value must be above zero.';
  if(!(p.open<p.close))return 'The depot must open before it closes.';
  for(const [i,s] of p.stops.entries()){
    if(!(s.early<=s.late))return 'Stop '+(i+1)+' closes before it opens.';
    if(!(s.service>=0&&s.load>=0))return 'Check the service time and load of stop '+(i+1)+'.';
  }
  return '';
}

/* One van's day. seq holds stop numbers. visits lists chargers used: {after, node, kwh}, where after is the
   position in seq that the charger follows (-1 is the depot). Times and battery levels come from here only. */
export function drive(p,seq,visits=[],electric=true){
  if(!seq.length)return {seq,events:[],cost:0,miles:0,used:0,charged:0,chargeMin:0,start:p.open,end:p.open,low:p.battery,late:0,load:0,waitMin:0};
  const first=visits.find(v=>v.after===-1)?.node??seq[0],w=p.stops[seq[0]-1];
  let at=0,t=first===seq[0]?Math.max(p.open,w.early-p.minutes[0][seq[0]]):p.open,e=p.battery,low=e,miles=0,charged=0,paid=0,chargeMin=0,late=0,load=0,waitMin=0;
  const start=t,events=[{type:'depot',node:0,arrive:t,begin:t,leave:t,in:e,out:e,miles:0}];
  const go=to=>{const d=p.miles[at][to];miles+=d;t+=p.minutes[at][to];e-=d*p.perMile;low=Math.min(low,e);at=to;};
  const charge=v=>{go(v.node);const s=p.chargers[v.node-1-p.stops.length],kw=Math.min(s.kw,p.vanKw),arrive=t,before=e,min=PLUG_MIN+v.kwh/kw*60;t+=min;e+=v.kwh;charged+=v.kwh;paid+=v.kwh*s.price;chargeMin+=min;events.push({type:'charge',node:v.node,arrive,begin:arrive+PLUG_MIN,leave:t,in:before,out:e,kwh:v.kwh,miles});};
  for(const v of visits)if(v.after===-1)charge(v);
  seq.forEach((c,k)=>{
    go(c);const s=p.stops[c-1],arrive=t;t=Math.max(t,s.early);waitMin+=t-arrive;late+=Math.max(0,t-s.late);load+=s.load;const begin=t;t+=s.service;
    events.push({type:'stop',node:c,arrive,begin,leave:t,in:e,out:e,miles});
    for(const v of visits)if(v.after===k)charge(v);
  });
  go(0);late+=Math.max(0,t-p.close);events.push({type:'depot',node:0,arrive:t,begin:t,leave:t,in:e,out:e,miles});
  const used=miles*p.perMile,pay=(t-start)/60*p.wage;
  const cost=pay+(electric?paid+(used-charged)*p.depotPrice:miles/p.mpg*p.diesel);
  return {seq,visits,events,cost,miles,used,charged,chargeMin,start,end:t,low,late,load,waitMin};
}

/* Best charger stops for a fixed order of customers. Labels keep time, battery and cost; a label is dropped
   when another is at least as good in all three. */
export function withCharging(p,seq){
  const n=p.stops.length,m=p.miles,mins=p.minutes,R=p.reserve,wage=p.wage/60,levels=[];
  for(let k=1;k<=16;k++){const v=p.battery*FAST_LIMIT*k/16;if(v>R)levels.push(v);}
  let load=0;for(const c of seq)load+=p.stops[c-1].load;if(load>p.capacity+EPS)return null;
  // Energy still needed to finish from the start of each leg, without detours.
  const need=Array(seq.length+2).fill(R);for(let k=seq.length;k>=0;k--)need[k]=(k===seq.length?R:need[k+1])+m[k?seq[k-1]:0][k<seq.length?seq[k]:0]*p.perMile;
  const open=Math.max(p.open,p.stops[seq[0]-1].early-mins[0][seq[0]]);
  let labels=[{t:open,e:p.battery,c:0,from:null,node:0}];
  const step=(a,to)=>{const e=a.e-m[a.node][to]*p.perMile;if(e<R-EPS)return null;const dt=mins[a.node][to];return {t:a.t+dt,e,c:a.c+dt*wage+m[a.node][to]*p.perMile*p.depotPrice,from:a,node:to};};
  const add=(list,x)=>{for(const y of list)if(y.c<=x.c+EPS&&y.t<=x.t+EPS&&y.e>=x.e-EPS)return;for(let i=list.length-1;i>=0;i--){const y=list[i];if(x.c<=y.c+EPS&&x.t<=y.t+EPS&&x.e>=y.e-EPS)list.splice(i,1);}list.push(x);};
  for(let k=0;k<=seq.length;k++){
    const to=k<seq.length?seq[k]:0,s=to?p.stops[to-1]:null,next=[];
    const arrive=a=>{const x=step(a,to);if(!x)return;if(s){if(x.t>s.late+EPS)return;const b=Math.max(x.t,s.early);x.c+=(b-x.t+s.service)*wage;x.t=b+s.service;}else if(x.t>p.close+EPS)return;add(next,x);};
    let wave=labels;for(const a of wave)arrive(a);wave=wave.filter(a=>a.e<need[k]-EPS);
    // Up to two chargers in a row between customers.
    for(let hop=0;hop<2;hop++){
      const out=[];
      for(const a of wave)for(let j=0;j<p.chargers.length;j++){
        const node=n+1+j;if(a.node===node)continue;const x=step(a,node);if(!x||x.t>p.close)continue;const q=p.chargers[j],kw=Math.min(q.kw,p.vanKw);
        const top=(k===seq.length?R:need[k+1])+m[node][to]*p.perMile;for(let q1=0;q1<levels.length;q1++){let L=levels[q1];if(L>top+.01){if(q1&&levels[q1-1]>=top)break;L=Math.min(L,top+.01);}const g=L-x.e;if(g<1)continue;const dt=PLUG_MIN+g/kw*60;out.push({t:x.t+dt,e:L,c:x.c+dt*wage+g*(q.price-p.depotPrice),from:x.from,node,kwh:g});}
      }
      // Compare only labels standing at the same charger.
      const by=new Map();for(const x of out){let l=by.get(x.node);if(!l)by.set(x.node,l=[]);add(l,x);}
      wave=[...by.values()].flat();for(const a of wave)arrive(a);
      if(next.length)break;
    }
    if(!next.length)return null;
    if(next.length>16){next.sort((a,b)=>a.c-b.c);const best=next.slice(0,10),rich=next.slice(10).sort((a,b)=>b.e-a.e).slice(0,6);labels=[...best,...rich];}else labels=next;
  }
  let best=null;for(const x of labels)if(!best||x.c<best.c)best=x;
  const chain=[];for(let x=best;x;x=x.from)chain.unshift(x);
  const visits=[];let k=-1;for(const x of chain.slice(1)){if(x.node>n)visits.push({after:k,node:x.node,kwh:x.kwh});else if(x.node)k++;}
  return trim(p,seq,visits);
}
// Charge only what the rest of the day needs, giving up the most expensive energy first.
function trim(p,seq,visits){
  const price=v=>{const q=p.chargers[v.node-1-p.stops.length];return q.price+p.wage/Math.min(q.kw,p.vanKw);};
  for(const v of [...visits].sort((a,b)=>price(b)-price(a))){
    const ev=drive(p,seq,visits).events,i=ev.findIndex(x=>x.type==='charge'&&x.node===v.node&&Math.abs(x.kwh-v.kwh)<1e-9);
    const slack=Math.min(...ev.slice(i+1).map(x=>x.in))-p.reserve;v.kwh=Math.max(0,v.kwh-Math.max(0,slack));
  }
  visits=visits.filter(v=>v.kwh>.01);const r=drive(p,seq,visits);
  return r.late<EPS&&r.low>=p.reserve-1e-6?r:null;
}
// A cost no real day can beat: straight driving plus the cheapest possible energy for any shortfall. Infinity means impossible.
function floor(p,seq,electric){
  let at=0,t=Math.max(p.open,p.stops[seq[0]-1].early-p.minutes[0][seq[0]]),miles=0,load=0,idle=0;const start=t;
  for(const c of seq){const q=p.stops[c-1];miles+=p.miles[at][c];const a=t+p.minutes[at][c];t=Math.max(a,q.early);idle+=t-a;if(t>q.late+EPS)return Infinity;t+=q.service;load+=q.load;at=c;}
  if(load>p.capacity+EPS)return Infinity;miles+=p.miles[at][0];t+=p.minutes[at][0];if(t>p.close+EPS)return Infinity;
  let extra=0;const lack=miles*p.perMile-p.battery+p.reserve;
  if(electric&&lack>EPS){if(!p.chargers.length)return Infinity;const kw=Math.min(p.vanKw,Math.max(...p.chargers.map(q=>q.kw)));extra=Math.max(0,PLUG_MIN+lack/kw*60-idle)/60*p.wage+lack*(Math.min(...p.chargers.map(q=>q.price))-p.depotPrice);} // charging may hide inside waiting time
  return extra+(t-start)/60*p.wage+(electric?miles*p.perMile*p.depotPrice:miles/p.mpg*p.diesel);
}
function bestDay(p,seq,electric){
  const r=drive(p,seq,[],electric);if(r.load>p.capacity+EPS||r.late>EPS)return null; // charging can only make it later
  return !electric||r.low>=p.reserve-EPS?r:withCharging(p,seq);
}

/* Remove some stops, put them back where they cost least, and sometimes keep a worse plan to escape dead ends. */
export function planFleet(p,{electric=true,seconds=5,rng=Math.random,onBest=()=>{},start=null}={}){
  const n=p.stops.length,V=Math.min(p.vans,n),MISS=5000,cache=new Map(),t0=performance.now(),until=t0+seconds*1000;
  const day=seq=>{if(!seq.length)return {cost:0};const k=seq.join();let r=cache.get(k);if(r===undefined){r=bestDay(p,seq,electric);if(cache.size>250000)cache.clear();cache.set(k,r);}return r;};
  const total=s=>s.routes.reduce((a,r)=>a+day(r).cost,0)+MISS*s.out.length;
  // Cheapest place for stop c in one van. Places are tried from the most promising bound down.
  const place=(r,c,blink)=>{
    const base=day(r).cost,list=[];for(let i=0;i<=r.length;i++){if(blink&&rng()<.06)continue;const q=[...r.slice(0,i),c,...r.slice(i)],b=floor(p,q,electric);if(b<Infinity)list.push([b,q]);}
    list.sort((a,b)=>a[0]-b[0]);let best=null,tries=0;for(const [b,q] of list){if(best&&b-base>=best.d-EPS||tries>=(blink?3:10)&&best)break;const d=day(q);tries++;if(d&&(!best||d.cost-base<best.d))best={d:d.cost-base,q};}
    return best;
  };
  const insert=(s,blink)=>{
    const wait=s.out;s.out=[];const table=wait.map(()=>Array(s.routes.length));let fresh=s.routes.map((_,v)=>v);
    while(wait.length){
      const empty=s.routes.findIndex(r=>!r.length);let pick=null;
      for(let w=0;w<wait.length;w++){
        for(const v of fresh)table[w][v]=!s.routes[v].length&&v!==empty?null:place(s.routes[v],wait[w],blink);
        let a=null,b=null;table[w].forEach((o,v)=>{if(!o)return;if(!a||o.d<a.d){b=a;a={...o,v};}else if(!b||o.d<b.d)b=o;});if(!a)continue;
        const score=(b?.d??a.d+400)-a.d-a.d*.2;if(!pick||score>pick.score)pick={...a,score,w};
      }
      if(!pick){s.out.push(...wait);return s;}
      const was=s.routes[pick.v].length;s.routes[pick.v]=pick.q;wait.splice(pick.w,1);table.splice(pick.w,1);fresh=[pick.v];
      if(!was){const e=s.routes.findIndex(r=>!r.length);if(e>=0)fresh.push(e);}
    }
    return s;
  };
  let cur;
  if(start){cur={routes:Array.from({length:V},()=>[]),out:[]};start.forEach((r,v)=>{if(v<V&&day(r))cur.routes[v]=[...r];else cur.out.push(...r);});const has=new Set([...cur.routes.flat(),...cur.out]);for(let c=1;c<=n;c++)if(!has.has(c))cur.out.push(c);insert(cur,false);}
  const fresh=insert({routes:Array.from({length:V},()=>[]),out:p.stops.map((_,i)=>i+1)},false);
  if(!cur||total(fresh)<total(cur))cur=fresh;
  let cost=total(cur),best=cur,bestCost=cost,rounds=0;const show=()=>onBest(result());
  const result=()=>({days:best.routes.filter(r=>r.length).map(day),missed:[...best.out].sort((a,b)=>a-b),cost:bestCost-MISS*best.out.length,seconds:(performance.now()-t0)/1000,rounds});
  show();
  while(performance.now()<until&&n>1){
    rounds++;const s={routes:cur.routes.map(r=>[...r]),out:[...cur.out]},take=Math.min(n,2+Math.floor(rng()*Math.min(6,n*.45))),gone=new Set(),mode=rng();
    if(mode<.15){const full=s.routes.filter(r=>r.length);for(const c of full[Math.floor(rng()*full.length)]??[])gone.add(c);}
    else if(mode<.7){const seed=1+Math.floor(rng()*n),near=p.stops.map((_,i)=>i+1).sort((a,b)=>p.miles[seed][a]-p.miles[seed][b]);for(let i=0;gone.size<take&&i<200;i++)gone.add(near[Math.floor(rng()**2.5*n)]);}
    else while(gone.size<take)gone.add(1+Math.floor(rng()*n));
    s.routes=s.routes.map(r=>r.filter(c=>!gone.has(c)));if(s.routes.some(r=>!day(r)))continue;
    s.out=[...new Set([...s.out,...gone])];insert(s,true);
    const c=total(s),heat=12*(1-(performance.now()-t0)/(seconds*1000))+.05;
    if(c<cost-EPS||rng()<Math.exp((cost-c)/heat)){cur=s;cost=c;if(c<bestCost-.005){best={routes:s.routes.map(r=>[...r]),out:[...s.out]};bestCost=c;show();}}
  }
  return result();
}

// A separate check of every rule, from the raw data, before a plan is shown.
export function checkFleet(p,plan){
  const seen=new Set(plan.missed),n=p.stops.length;if(plan.days.length>p.vans)return 'The plan uses too many vans';
  for(const d of plan.days){
    let at=0,t=d.start,e=p.battery,load=0;if(t<p.open-EPS)return 'A van leaves before the depot opens';
    for(const v of d.events.slice(1)){
      t+=p.minutes[at][v.node];e-=p.miles[at][v.node]*p.perMile;at=v.node;
      if(e<p.reserve-1e-4)return 'A van would drop below its battery reserve';if(Math.abs(t-v.arrive)>1e-3||Math.abs(e-v.in)>1e-3)return 'The timetable does not add up';
      if(v.type==='stop'){if(seen.has(v.node))return 'A stop is visited twice';seen.add(v.node);const s=p.stops[v.node-1];t=Math.max(t,s.early);if(t>s.late+1e-3)return 'A stop is reached after it closes';t+=s.service;load+=s.load;}
      else if(v.type==='charge'){const q=p.chargers[v.node-n-1];if(!(v.kwh>0)||e+v.kwh>p.battery*FAST_LIMIT+1e-3)return 'A van charges past the limit';t+=PLUG_MIN+v.kwh/Math.min(q.kw,p.vanKw)*60;e+=v.kwh;}
    }
    if(at!==0||t>p.close+1e-3)return 'A van returns after the depot closes';if(load>p.capacity+1e-3)return 'A van is overloaded';
  }
  return seen.size===n?'':'A stop was lost';
}

// Battery at every moment of a day, as straight pieces: {t0,t1,e0,e1,kind,from,to}.
export function timeline(p,d){
  const out=[],v=d.events;
  for(let i=1;i<v.length;i++){
    out.push({kind:'drive',t0:v[i-1].leave,t1:v[i].arrive,e0:v[i-1].out,e1:v[i].in,from:v[i-1].node,to:v[i].node});
    if(v[i].type==='charge'){out.push({kind:'plug',t0:v[i].arrive,t1:v[i].begin,e0:v[i].in,e1:v[i].in,to:v[i].node});out.push({kind:'charge',t0:v[i].begin,t1:v[i].leave,e0:v[i].in,e1:v[i].out,to:v[i].node});}
    else if(v[i].type==='stop')out.push({kind:'stop',t0:v[i].arrive,t1:v[i].leave,e0:v[i].in,e1:v[i].in,to:v[i].node});
  }
  return out;
}
// Where the battery first reaches empty, if it does.
export function stranded(p,d){
  for(const s of timeline(p,d))if(s.kind==='drive'&&s.e1<-EPS&&s.e0>=-EPS){const f=s.e0/(s.e0-s.e1);return {t:s.t0+f*(s.t1-s.t0),from:s.from,to:s.to,part:f,short:-d.low,missed:d.events.filter(v=>v.type==='stop'&&v.arrive>s.t0+f*(s.t1-s.t0)).length};}
  return null;
}

/* Try a new charger at each place in turn, search longer at the best one, and give today's chargers the same
   extra search so the comparison is fair. */
export function placeCharger(p,plan,{kw=150,price=.5,seconds=.35,refine=3,worth=3,rng=Math.random,onTry=()=>{}}={}){
  const n=p.stops.length,cut=(m,i)=>{const r=m.map(row=>[...row,row[i]]);r.push([...m[i],0]);return r;},start=plan.days.map(d=>d.seq);
  const near=i=>Math.min(Infinity,...p.chargers.map((_,j)=>p.miles[i][n+1+j])),better=(a,b)=>a.missed.length<b.missed.length||a.missed.length===b.missed.length&&a.cost<b.cost;
  const add=i=>({...p,chargers:[...p.chargers,{kw,price}],miles:cut(p.miles,i),minutes:cut(p.minutes,i)});let best=null;
  const places=p.stops.map((_,i)=>i+1).filter(i=>near(i)>3);
  places.forEach((i,k)=>{onTry(i,k,places.length);const q=add(i),r=planFleet(q,{seconds,rng,start});if(!checkFleet(q,r)&&(!best||better(r,best.plan)))best={stop:i,plan:r};});
  if(!best)return {now:plan};
  const q=add(best.stop),r=planFleet(q,{seconds:refine,rng,start:best.plan.days.map(d=>d.seq)});if(!checkFleet(q,r)&&better(r,best.plan))best.plan=r;
  const again=planFleet(p,{seconds:refine,rng,start}),now=!checkFleet(p,again)&&better(again,plan)?again:plan,gain=now.missed.length-best.plan.missed.length,saves=now.cost-best.plan.cost;
  return gain>0||gain===0&&saves>=worth?{now,...best,gain,saves}:{now};
}
