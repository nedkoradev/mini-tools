// Orthographic 3D projection of the same cuboid model, independent of WebGL.
// World coordinates are millimetres. Visible faces are depth sorted.
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
const faces=[
  {ix:[0,4,6,2],normal:[-1,0,0],shade:.78},
  {ix:[1,3,7,5],normal:[1,0,0],shade:.82},
  {ix:[0,1,5,4],normal:[0,-1,0],shade:.66},
  {ix:[2,6,7,3],normal:[0,1,0],shade:1.04},
  {ix:[0,2,3,1],normal:[0,0,-1],shade:.73},
  {ix:[4,5,7,6],normal:[0,0,1],shade:.96}
];
function tint(hex,f){const num=parseInt(hex.slice(1),16);return 'rgb('+[num>>16&255,num>>8&255,num&255].map(v=>Math.max(0,Math.min(255,Math.round(v*f)))).join(',')+')'}
export class CanvasView{
  constructor(host,onSelect){
    this.host=host;this.onSelect=onSelect;this.canvas=document.createElement('canvas');this.canvas.setAttribute('aria-label','Интерактивен 3D изглед (софтуерна проекция)');this.ctx=this.canvas.getContext('2d');host.replaceChildren(this.canvas);
    this.parts=[];this.yaw=.58;this.pitch=.42;this.zoom=1;this.center=[0,0,0];this.extent=800;this.polys=[];
    new ResizeObserver(()=>this.draw()).observe(host);
    this.canvas.addEventListener('pointerdown',e=>{this.drag={x:e.clientX,y:e.clientY,yaw:this.yaw,pitch:this.pitch};this.canvas.setPointerCapture(e.pointerId)});
    this.canvas.addEventListener('pointermove',e=>{if(!this.drag)return;const dx=e.clientX-this.drag.x,dy=e.clientY-this.drag.y;this.yaw=this.drag.yaw-dx*.009;this.pitch=Math.max(-1.35,Math.min(1.45,this.drag.pitch+dy*.009));this.draw()});
    this.canvas.addEventListener('pointerup',e=>{if(!this.drag)return;const d=this.drag;this.drag=null;if(Math.hypot(e.clientX-d.x,e.clientY-d.y)>5)return;const r=this.canvas.getBoundingClientRect();const x=e.clientX-r.left,y=e.clientY-r.top;for(let i=this.polys.length-1;i>=0;i--){const poly=this.polys[i];const path=this.path(poly.points);if(this.ctx.isPointInPath(path,x*this.dpr,y*this.dpr)){this.onSelect(poly.id,e.altKey);break}}});
    this.canvas.addEventListener('pointercancel',()=>this.drag=null);
    this.canvas.addEventListener('wheel',e=>{e.preventDefault();this.zoom=Math.min(5,Math.max(.25,this.zoom*Math.exp(-e.deltaY*.001)));this.draw()},{passive:false});
  }
  set(parts,palette,marked){this.parts=parts;this.palette=palette;this.marked=marked;this.draw()}
  fit(preset){if(preset==='front'){this.yaw=0;this.pitch=0}if(preset==='iso'){this.yaw=.58;this.pitch=.42}
    if(this.parts.length){const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const p of this.parts)for(let i=0;i<3;i++){min[i]=Math.min(min[i],p.position[i]);max[i]=Math.max(max[i],p.position[i]+p.size[i])}
      this.center=min.map((v,i)=>(v+max[i])/2);this.extent=Math.max(100,Math.hypot(...max.map((v,i)=>v-min[i])));this.zoom=1}this.draw()
  }
  path(points){const p=new Path2D();points.forEach(([x,y],i)=>i?p.lineTo(x,y):p.moveTo(x,y));p.closePath();return p}
  draw(){
    const w=this.host.clientWidth,h=this.host.clientHeight;if(!w||!h||!this.ctx)return;
    const dpr=this.dpr=Math.min(devicePixelRatio||1,2);if(this.canvas.width!==Math.round(w*dpr)||this.canvas.height!==Math.round(h*dpr)){this.canvas.width=Math.round(w*dpr);this.canvas.height=Math.round(h*dpr)}
    const c=this.ctx;c.setTransform(dpr,0,0,dpr,0,0);c.fillStyle='#e8edf2';c.fillRect(0,0,w,h);
    const sy=Math.sin(this.yaw),cy=Math.cos(this.yaw),sp=Math.sin(this.pitch),cp=Math.cos(this.pitch);
    const right=[cy,0,-sy],up=[-sy*sp,cp,-cy*sp],eye=[sy*cp,sp,cy*cp],scale=Math.min(w,h)*.88/this.extent*this.zoom;
    const project=p=>{const q=sub(p,this.center);return [w/2+dot(q,right)*scale,h/2-dot(q,up)*scale,dot(q,eye)]};
    c.lineWidth=.65;c.strokeStyle='#c2ccd5';const g=Math.ceil(this.extent/200)*200;let ground=Math.min(0,...this.parts.map(p=>p.position[1]))-1;
    for(let i=-g;i<=g;i+=100){for(const [a,b] of [[[this.center[0]-g,ground,this.center[2]+i],[this.center[0]+g,ground,this.center[2]+i]],[[this.center[0]+i,ground,this.center[2]-g],[this.center[0]+i,ground,this.center[2]+g]]]){const pa=project(a),pb=project(b);c.beginPath();c.moveTo(pa[0],pa[1]);c.lineTo(pb[0],pb[1]);c.stroke()}}
    const polys=[];for(const p of this.parts){const pos=p.position,size=p.size;const corners=Array.from({length:8},(_,i)=>project([pos[0]+(i&1?size[0]:0),pos[1]+(i&2?size[1]:0),pos[2]+(i&4?size[2]:0)]));for(const f of faces){if(dot(f.normal,eye)<=1e-8)continue;const points=f.ix.map(i=>corners[i]);polys.push({id:p.id,points,depth:points.reduce((s,v)=>s+v[2],0)/4,fill:tint(this.palette[p.material],f.shade),marked:this.marked.has(p.id)})}}
    polys.sort((a,b)=>a.depth-b.depth);for(const p of polys){const path=this.path(p.points);c.fillStyle=p.fill;c.fill(path);c.strokeStyle=p.marked?'#1d75ae':'#81796e';c.lineWidth=p.marked?1.2:.65;c.stroke(path)}this.polys=polys;
  }
}
