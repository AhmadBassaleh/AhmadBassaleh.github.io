import {solveLocal,solveAnneal,solveExact,tspError,checkTour} from './tsp-engine.mjs';
const methods={local:solveLocal,sa:solveAnneal,exact:solveExact};
self.onmessage=async({data})=>{
  const {pts,method,seconds,seed,matrix,timing}=data;
  try{
    const error=tspError(pts,matrix,timing);if(error)throw Error(error);
    const result=await methods[method](pts,seconds,seed,frame=>self.postMessage({type:'frame',frame}),matrix,timing);
    // Independent check before anything is reported as a valid tour.
    if(result.feasible){const v=checkTour(result.tour,pts,matrix,timing);if(!v.ok)throw Error(v.error);result.cost=v.objective;}
    self.postMessage({type:'result',result});
  }catch(e){self.postMessage({type:'error',message:e.message||String(e)});}
};
