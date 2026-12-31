import {planFleet,checkFleet,placeCharger,evError} from './ev-engine.mjs?v=1';
import {seeded} from '../routeopt/engine.mjs';
self.onmessage=({data})=>{
  const {problem,run,seconds,want,plan:now}=data;
  try{
    const error=evError(problem);if(error)throw Error(error);
    if(want==='place')return self.postMessage({kind:'placed',run,best:placeCharger(problem,now,{rng:seeded(3),onTry:(stop,k,of)=>self.postMessage({kind:'try',run,stop,k:k+1,of})})});
    const plain=planFleet(problem,{electric:false,seconds:want==='plain'?1.2:1,rng:seeded(5)});self.postMessage({kind:'plain',run,plan:plain});
    if(want==='plain')return;
    const plan=planFleet(problem,{seconds,rng:seeded(9),start:plain.days.map(d=>d.seq),onBest:b=>self.postMessage({kind:'better',run,plan:b})});
    const wrong=checkFleet(problem,plan);if(wrong)throw Error(wrong+'. Please try again.');
    self.postMessage({kind:'done',run,plan});
  }catch(e){self.postMessage({kind:'error',run,message:e.message||String(e)});}
};
