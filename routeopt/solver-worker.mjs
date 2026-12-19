import {annealMD,mipMD,mdInputError,validateMD} from './multidepot.mjs';
import {annealFleet,mipFleet,fleetInputError,validateFleet} from './fleet.mjs';
import {anneal,mip,inputError,validate} from './engine.mjs';
self.onmessage=async ({data})=>{
  const {pts,capacity,vehicles,seconds,seed,method,matrix=null,timing=null,fleet=null,access=null,multi=null}=data;
  const check=(routes,types,depots)=>multi?validateMD(routes,types,depots,pts,multi,matrix,timing,access):fleet?validateFleet(routes,types,pts,fleet,matrix,timing,access):validate(routes,pts,capacity,vehicles,matrix,timing);
  const send=p=>{
    // Every incumbent delivered to the UI has passed independent feasibility validation.
    if(p.routes){
      const v=check(p.routes,p.routeTypes,p.routeDepots);
      if(!v.ok)throw new Error(v.error);
      p={...p,cost:v.objective};
    }
    self.postMessage({type:'progress',...p});
  };
  try{
    const err=multi?mdInputError(pts,multi,matrix,timing,access):fleet?fleetInputError(pts,fleet,matrix,timing,access):inputError(pts,capacity,vehicles,matrix,timing);if(err)throw new Error(err);
    if(method!=='sa'&&method!=='mip')throw new Error('Choose simulated annealing or mixed-integer programming.');
    if(!Number.isFinite(seconds)||seconds<=0)throw new Error('Set a positive runtime.');
    let result;
    if(method==='sa')result=multi?annealMD(pts,multi,seconds,seed,send,matrix,timing,access):fleet?annealFleet(pts,fleet,seconds,seed,send,matrix,timing,access):anneal(pts,capacity,vehicles,seconds,seed,send,matrix,timing);
    else{send({phase:'Solving MILP with HiGHS'});result=multi?await mipMD(pts,multi,seconds,seed,send,matrix,timing,access):fleet?await mipFleet(pts,fleet,seconds,seed,send,matrix,timing,access):await mip(pts,capacity,vehicles,seconds,seed,send,matrix,timing);}
    if(result.routes){const v=check(result.routes,result.routeTypes,result.routeDepots);if(!v.ok)throw new Error(v.error);}
    self.postMessage({type:'result',result});
  }catch(e){self.postMessage({type:'error',message:e.message||String(e)});}
};
