// Example: a Wichita depot serving central Kansas. Chargers are public fast chargers named in the
// Kansas DOT "Charge Up Kansas" NEVI plan, Appendix A. Map positions are approximate. That list says
// whether a site meets the federal 150 kW rule: sites that do are set to 150 kW, the others to 50 kW.
const at=(name,y,x,more)=>({name,x,y,...more}),stop=(name,y,x,load,early=480,late=1020)=>at(name,y,x,{load,early,late,service:20});
export const DEPOT=at('Wichita depot',37.6872,-97.3375);
export const STOPS=[stop('Newton',38.0467,-97.345,420),stop('Marion',38.3484,-97.0172,260),stop('Emporia',38.4039,-96.1817,540,540,900),stop('El Dorado',37.8172,-96.8623,480),stop('Winfield',37.2398,-96.9956,390),stop('Arkansas City',37.062,-97.0384,450,480,840),stop('Wellington',37.2653,-97.3717,310),stop('Anthony',37.1534,-98.0312,220),stop('Kingman',37.6458,-98.1137,240,480,720),stop('Pratt',37.6439,-98.7376,350),stop('Great Bend',38.3645,-98.7648,560,600,960),stop('Lyons',38.345,-98.2017,230),stop('Hutchinson',38.0608,-97.9298,610),stop('McPherson',38.3706,-97.6642,430),stop('Salina',38.8403,-97.6114,650,480,780)];
export const CHARGERS=[at("Casey's, Salina",38.8462,-97.5977,{kw:150,price:.5}),at('24/7 Travel Store, McPherson',38.3712,-97.629,{kw:50,price:.5}),at('Midwest Ford, Hutchinson',38.0873,-97.9045,{kw:50,price:.5}),at('Flying J, Emporia',38.4118,-96.248,{kw:150,price:.5}),at('Turnpike service area, El Dorado',37.805,-96.97,{kw:50,price:.5}),at('Towne East, Wichita',37.681,-97.244,{kw:150,price:.5})];
// Used only when the road service cannot be reached. Factors fitted to three real Kansas trips.
export function estimate(pts){
  const r=Math.PI/180,miles=pts.map(a=>pts.map(b=>a===b?0:1.17*7917.6*Math.asin(Math.sqrt(Math.sin((b.y-a.y)*r/2)**2+Math.cos(a.y*r)*Math.cos(b.y*r)*Math.sin((b.x-a.x)*r/2)**2))));
  return {miles,minutes:miles.map(row=>row.map(d=>d?3+d/54*60:0)),estimated:true};
}
