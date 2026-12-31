// Street geometry stored per directed leg "i,j", so every tour shown during a
// replay can follow real roads, not only the final one.
const near=(line,p,from)=>{let best=from,d=Infinity;for(let k=from;k<line.length;k++){const e=(line[k][0]-p.x)**2+(line[k][1]-p.y)**2;if(e<d){d=e;best=k;}}return best;};

// Split BassRouting's saved closed routes at their stops.
export function legsFromRoutes(geometries,points){
  const legs={};
  for(const key in geometries){
    const seq=key.split(',').map(Number),line=geometries[key].coordinates;let from=0;
    seq.slice(1).forEach((j,k)=>{
      const last=k===seq.length-2;let to=last?line.length-1:from;
      if(!last){
        // The stop must split the line so the next stop is still ahead of it.
        to=near(line,points[j],from+1);
      }
      if(to>from)legs[seq[k]+','+j]=line.slice(from,to+1);
      from=to;
    });
  }
  return legs;
}
export const legsOf=cycle=>cycle.length<2?[]:cycle.map((v,k)=>v+','+cycle[(k+1)%cycle.length]);

// One request covers many legs: a1;b1;a2;b2;… and the odd-numbered links are skipped.
export function legRequest(keys,points){
  const at=i=>points[i].x+','+points[i].y;
  return '/route/v1/driving/'+keys.map(k=>k.split(',').map(at).join(';')).join(';')+'?overview=false&steps=true&geometries=geojson&continue_straight=false&generate_hints=false';
}
export function readLegs(keys,response){
  const got=response?.routes?.[0]?.legs,out={};if(!Array.isArray(got))throw Error('Road service returned no path');
  keys.forEach((key,k)=>{const line=(got[2*k]?.steps??[]).flatMap(s=>s.geometry?.coordinates??[]);if(line.length>1)out[key]=line;});
  return out;
}
