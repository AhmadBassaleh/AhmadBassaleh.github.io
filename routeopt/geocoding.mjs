// Photon is used only for occasional explicit public-place lookups.
// No autocomplete, background calls or bulk geocoding.
export const GEOCODER='https://photon.komoot.io';
export function publicPlaceSearchUrl(query){
 return GEOCODER+'/api/?q='+encodeURIComponent(query.trim())+'&limit=5';
}
export function parsePublicPlaces(data){
 if(!Array.isArray(data?.features))throw Error('Invalid geocoder response');
 return data.features.flatMap(f=>{
  const [lon,lat]=Array.isArray(f?.geometry?.coordinates)?f.geometry.coordinates:[];
  if(f?.geometry?.type!=='Point'||!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>85.05)return [];
  const p=f.properties||{},name=typeof p.name==='string'?p.name:'',street=[p.housenumber,p.street].filter(s=>typeof s==='string'&&s.trim()).join(' ');
  const label=[...new Set([name,street,p.city,p.district,p.county,p.state,p.postcode,p.country].filter(s=>typeof s==='string'&&s.trim()))].join(', ');
  return label?[{lon,lat,name:name||street||label,display_name:label}]:[];
 }).slice(0,5);
}
