// Small 3D viewer for boxes in a truck: orthographic, drawn on a canvas.
const EPS=1e-6;
const mix=(hex,to,k)=>{const n=parseInt(hex.slice(1),16),c=[n>>16,n>>8&255,n&255];return 'rgb('+c.map(v=>Math.round(v+(to-v)*k)).join(',')+')';};
export class LoadView{
  constructor(canvas,color){this.canvas=canvas;this.color=color;this.yaw=-32;this.pitch=24;this.space=null;this.boxes=[];this.shown=0;this.hot=-1;this.order=new Map();}
  set(space,boxes,door){this.space=space;this.boxes=boxes;this.door=door;this.order.clear();}
  axes(){const a=this.yaw*Math.PI/180,p=this.pitch*Math.PI/180;return {c:Math.cos(a),s:Math.sin(a),cp:Math.cos(p),sp:Math.sin(p)};}
  // Back-to-front order; it only changes when the viewing quadrant does.
  sorted(px,py){
    const key=px+','+py;if(this.order.has(key))return this.order.get(key);
    const B=this.boxes,n=B.length,behind=B.map(()=>[]);
    const back=(a,b)=>a.z+a.h<=b.z+EPS||(px?a.x+a.l<=b.x+EPS:b.x+b.l<=a.x+EPS)||(py?a.y+a.w<=b.y+EPS:b.y+b.w<=a.y+EPS);
    for(let i=0;i<n;i++)for(let j=0;j<n;j++)if(i!==j&&back(B[j],B[i])&&!back(B[i],B[j]))behind[i].push(j);
    const done=new Uint8Array(n),out=[],visit=i=>{if(done[i])return;done[i]=1;for(const j of behind[i])visit(j);out.push(i);};
    for(let i=0;i<n;i++)visit(i);this.order.set(key,out);return out;
  }
  draw(){
    const cv=this.canvas,W=cv.clientWidth,H=cv.clientHeight,S=this.space;if(!W||!H||!S)return;
    const d=Math.min(2,devicePixelRatio||1);if(cv.width!==Math.round(W*d)||cv.height!==Math.round(H*d)){cv.width=Math.round(W*d);cv.height=Math.round(H*d);}
    const g=cv.getContext('2d');g.setTransform(d,0,0,d,0,0);g.clearRect(0,0,W,H);g.lineJoin='round';
    const {c,s,cp,sp}=this.axes(),raw=(x,y,z)=>{const X=x-S.l/2,Y=y-S.w/2,Z=z-S.h/2;return [X*c-Y*s,-(Z*cp+(X*s+Y*c)*sp)];};
    const corners=[0,S.l].flatMap(x=>[0,S.w].flatMap(y=>[0,S.h].map(z=>raw(x,y,z)))),xs=corners.map(p=>p[0]),ys=corners.map(p=>p[1]);
    const k=Math.min((W-56)/(Math.max(...xs)-Math.min(...xs)),(H-64)/(Math.max(...ys)-Math.min(...ys))),P=(x,y,z)=>{const q=raw(x,y,z);return [W/2+q[0]*k,H/2+q[1]*k];};
    const poly=(pts,fill,line,w=1,dash=[])=>{g.beginPath();pts.forEach((p,i)=>i?g.lineTo(...p):g.moveTo(...p));g.closePath();if(fill){g.fillStyle=fill;g.fill();}if(line){g.setLineDash(dash);g.strokeStyle=line;g.lineWidth=w;g.stroke();g.setLineDash([]);}};
    const px=s<0,py=c<0,bx=px?0:S.l,by=py?0:S.w,ink='#14232c';
    poly([P(0,0,0),P(S.l,0,0),P(S.l,S.w,0),P(0,S.w,0)],'#ebe8dd','#8b948f');
    poly([P(bx,0,0),P(bx,S.w,0),P(bx,S.w,S.h),P(bx,0,S.h)],this.door&&bx===S.l?null:'#f4f2ea','#b9bdb5');
    poly([P(0,by,0),P(S.l,by,0),P(S.l,by,S.h),P(0,by,S.h)],'#f0eee5','#b9bdb5');
    this.hit=[];
    for(const i of this.sorted(px,py)){
      if(i>=this.shown)continue;const b=this.boxes[i],col=this.color(b.type),hot=i===this.hot,edge=hot?ink:mix(col,20,.45),w=hot?2.5:.8;
      const x=px?b.x+b.l:b.x,y=py?b.y+b.w:b.y,z=b.z+b.h;
      const faces=[[[P(x,b.y,b.z),P(x,b.y+b.w,b.z),P(x,b.y+b.w,z),P(x,b.y,z)],mix(col,0,.16)],[[P(b.x,y,b.z),P(b.x+b.l,y,b.z),P(b.x+b.l,y,z),P(b.x,y,z)],col],[[P(b.x,b.y,z),P(b.x+b.l,b.y,z),P(b.x+b.l,b.y+b.w,z),P(b.x,b.y+b.w,z)],mix(col,255,.32)]];
      for(const [pts,fill] of faces){poly(pts,fill,edge,w);this.hit.push([pts,i]);}
    }
    // Near edges of the space, so the boxes read as inside it.
    const fx=S.l-bx,fy=S.w-by,line=(a,b)=>{g.beginPath();g.moveTo(...a);g.lineTo(...b);g.stroke();};
    g.strokeStyle='#14232c66';g.lineWidth=1;g.setLineDash([4,4]);line(P(fx,fy,0),P(fx,fy,S.h));line(P(0,fy,S.h),P(S.l,fy,S.h));line(P(fx,0,S.h),P(fx,S.w,S.h));g.setLineDash([]);
    g.fillStyle='#39494d';g.font='600 12px Inter,sans-serif';g.textAlign='center';g.textBaseline='middle';
    const tag=(t,x)=>{const p=P(x,fy,0),q=P(S.l/2,fy,0),dx=p[0]-q[0];g.textAlign=dx>4?'right':dx<-4?'left':'center';g.fillText(t,p[0]+(dx>4?-6:dx<-4?6:0),p[1]+(this.pitch>80?14:16)+Math.max(0,(q[1]-p[1])*.06));};
    if(this.door){
      const f=P(0,fy,0),r=P(S.l,fy,0),apart=Math.abs(f[0]-r[0])>130;
      // Only label the far end when it is clear of the near one.
      if(apart||f[1]>=r[1])tag('Front',0);if(apart||r[1]>f[1])tag('Rear door',S.l);
    }
  }
  at(px,py){
    const inside=(pts)=>{let r=false;for(let i=0,j=pts.length-1;i<pts.length;j=i++){const [xi,yi]=pts[i],[xj,yj]=pts[j];if((yi>py)!==(yj>py)&&px<(xj-xi)*(py-yi)/(yj-yi)+xi)r=!r;}return r;};
    for(let k=this.hit.length-1;k>=0;k--)if(inside(this.hit[k][0]))return this.hit[k][1];return -1;
  }
}
