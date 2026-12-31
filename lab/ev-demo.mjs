// Example: two vans serving towns around Wichita. Chargers are public fast chargers named in the
// Kansas DOT "Charge Up Kansas" NEVI plan, Appendix A. Map positions are approximate. That list says
// whether a site meets the federal 150 kW rule: sites that do are set to 150 kW, the others to 50 kW.
const at=(name,y,x,more)=>({name,x,y,...more}),stop=(name,y,x,load=150,early=480,late=1020)=>at(name,y,x,{load,early,late,service:15});
export const DEPOT=at('Wichita depot',37.6872,-97.3375);
export const STOPS=[stop('Valley Center',37.8347,-97.3734,180),stop('Sedgwick',37.9167,-97.4226,120),stop('Bel Aire',37.76,-97.267,160),stop('Benton',37.7886,-97.1087,140),stop('Towanda',37.7975,-96.9995,130),stop('Augusta',37.6867,-96.9767,220),stop('Andover',37.7139,-97.1364,240),stop('Rose Hill',37.5586,-97.1353,150),stop('Mulvane',37.4745,-97.2439,170),stop('Derby',37.5456,-97.2689,260),stop('Clearwater',37.5028,-97.5045,130),stop('Goddard',37.6597,-97.5753,190),stop('Colwich',37.7792,-97.5362,120),stop('Maize',37.7792,-97.4673,210)];
export const CHARGERS=[at('Hatchett Hyundai West, Wichita',37.697,-97.444,{kw:50,price:.5}),at('Towne East, Wichita',37.681,-97.244,{kw:150,price:.5}),at('Hatchett Genesis, Wichita',37.7085,-97.206,{kw:50,price:.5}),at('Turnpike service area, El Dorado',37.805,-96.97,{kw:50,price:.5})];
// Used only when the road service cannot be reached. Longer trips fitted to three real Kansas drives.
export function estimate(pts){
  const r=Math.PI/180,miles=pts.map(a=>pts.map(b=>a===b?0:1.2*7917.6*Math.asin(Math.sqrt(Math.sin((b.y-a.y)*r/2)**2+Math.cos(a.y*r)*Math.cos(b.y*r)*Math.sin((b.x-a.x)*r/2)**2))));
  return {miles,minutes:miles.map(row=>row.map(d=>d?4+d/52*60:0)),estimated:true};
}
