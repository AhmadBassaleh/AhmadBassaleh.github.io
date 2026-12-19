// Arrow positions are spaced in screen pixels along the ordered polyline.
// Intersect each segment with the viewport before sampling to avoid generating
// off-screen arrows even when zoomed far into a very long road route.
function clipped(a,b,w,h,pad){
 const dx=b.x-a.x,dy=b.y-a.y;
 let lo=0,hi=1;
 for(const [p,q] of [[-dx,a.x-pad],[dx,w-pad-a.x],[-dy,a.y-pad],[dy,h-pad-a.y]]){
  if(!p){if(q<0)return null;continue;}
  const r=q/p;
  if(p<0)lo=Math.max(lo,r);else hi=Math.min(hi,r);
  if(lo>hi)return null;
 }
 return [lo,hi];
}
export function routeArrowPositions(points,width,height,{spacing=70,phase=35,padding=11}={}){
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<=2*padding||height<=2*padding||!Number.isFinite(spacing)||spacing<12)return [];
 const arrows=[];let traveled=0,fallback=null;
 for(let i=1;i<points.length;i++){
  const a=points[i-1],b=points[i];
  if(!Number.isFinite(a.x)||!Number.isFinite(a.y)||!Number.isFinite(b.x)||!Number.isFinite(b.y))continue;
  const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
  if(len<1e-8)continue;
  const segment=clipped(a,b,width,height,padding);
  if(segment){
   const [lo,hi]=segment,visibleLength=(hi-lo)*len,angle=Math.atan2(dy,dx)*180/Math.PI;
   const from=traveled+lo*len,to=traveled+hi*len;
   for(let t=phase+Math.ceil((from-phase)/spacing)*spacing;t<=to+1e-8;t+=spacing){
    const f=Math.min(hi,Math.max(lo,(t-traveled)/len));
    arrows.push({x:a.x+f*dx,y:a.y+f*dy,angle});
   }
   if(visibleLength>=14&&(!fallback||visibleLength>fallback.length)){const f=(lo+hi)/2;fallback={length:visibleLength,x:a.x+f*dx,y:a.y+f*dy,angle};}
  }
  traveled+=len;
 }
 return arrows.length?arrows:fallback?[{x:fallback.x,y:fallback.y,angle:fallback.angle}]:[];
}
