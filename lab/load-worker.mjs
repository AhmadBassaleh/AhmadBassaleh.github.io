import {planLoad,checkPlan,loadError} from './load-engine.mjs';
import {seeded} from '../routeopt/engine.mjs';
self.onmessage=({data})=>{
  const {types,space,seconds,byStop,run}=data;
  try{
    const error=loadError(space,types);if(error)throw Error(error);
    const plan=planLoad(types,space,{seconds,byStop,rng:seeded(7),onBest:p=>self.postMessage({kind:'better',run,plan:p})});
    // Nothing is reported as a finished plan until it passes a separate check.
    const wrong=checkPlan(plan,types,space,byStop);if(wrong)throw Error(wrong+'. Please try again.');
    self.postMessage({kind:'done',run,plan});
  }catch(e){self.postMessage({kind:'error',run,message:e.message||String(e)});}
};
