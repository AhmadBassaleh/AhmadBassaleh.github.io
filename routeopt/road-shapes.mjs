// Geometry and optimization costs are separate. Fetch only the final closed
// route sequences, preserving the solver's order and each route's home depot.
export function validRoadShape(shape){
 return Array.isArray(shape?.coordinates)&&shape.coordinates.length>=2&&shape.coordinates.every(p=>Array.isArray(p)&&p.length>=2&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90);
}
export function missingRoadShapes(sequences,geometries){
 return sequences.filter(seq=>!validRoadShape(geometries?.[seq.join(',')]));
}
export function roadShapeRequest(sequence,points){
 if(sequence.length<3||sequence[0]!==sequence.at(-1))throw Error('Expected a closed vehicle route.');
 const coords=sequence.map(i=>{const p=points[i];if(!p||!Number.isFinite(p.x)||!Number.isFinite(p.y))throw Error('Invalid route coordinate.');return p.x+','+p.y;});
 // Route service preserves input waypoint order (not the trip/TSP service).
 return '/route/v1/driving/'+coords.join(';')+'?overview=full&geometries=geojson&steps=false&continue_straight=false&generate_hints=false';
}
export function readRoadShape(response){
 const g=response?.routes?.[0];
 const shape={coordinates:g?.geometry?.coordinates,distance:g?.distance/1609.344,duration:g?.duration/60};
 if(g?.geometry?.type!=='LineString'||!validRoadShape(shape)||!Number.isFinite(shape.distance)||shape.distance<0||!Number.isFinite(shape.duration)||shape.duration<0)throw Error('Road service returned an invalid path.');
 return shape;
}
// Cancelled requests never write into a stale cache; callers may safely start
// another solve or edit a location while a geometry request is pending.
export async function loadRoadShapes({sequences,points,geometries,request,signal,onShape=()=>{}}){
 for(const seq of missingRoadShapes(sequences,geometries)){
  signal?.throwIfAborted();
  const key=seq.join(',');
  if(validRoadShape(geometries[key]))continue;
  const shape=readRoadShape(await request(roadShapeRequest(seq,points),signal));
  signal?.throwIfAborted();
  geometries[key]=shape;
  onShape(key,shape);
 }
}
