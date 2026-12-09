// Artwork masks are convex rectangles (optionally rounded) or ellipses.
// Keep visible portions of existing strokes; don't invent a stroke at the
// clipped edge. Intersect nested masks in document coordinates.
const cross=(ax,ay,bx,by)=>ax*by-ay*bx;
const near=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)<1e-8;

export function clipRegion(points){
  const ring=points.filter((p,i)=>!i||!near(p,points[i-1]));
  if(ring.length>1&&near(ring[0],ring.at(-1)))ring.pop();
  if(ring.length<3)return {edges:[],empty:true};
  const origin=ring[0];
  const area=ring.slice(1).reduce((sum,a,i)=>{
    const b=ring[i+2];return b?sum+cross(a.x-origin.x,a.y-origin.y,b.x-origin.x,b.y-origin.y):sum;
  },0);
  if(!Number.isFinite(area)||Math.abs(area)<1e-16)return {edges:[],empty:true};
  const sign=Math.sign(area);
  const edges=ring.map((a,i)=>{
    const b=ring[(i+1)%ring.length],dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy);
    return {x:a.x,y:a.y,nx:-sign*dy/len,ny:sign*dx/len};
  });
  const xs=ring.map(p=>p.x),ys=ring.map(p=>p.y);
  return {edges,minX:Math.min(...xs),minY:Math.min(...ys),maxX:Math.max(...xs),maxY:Math.max(...ys)};
}

export function clipPolyline(points,clips){
  if(!clips.length)return [points];
  if(clips.some(c=>c.empty))return [];
  const visible=[];
  let run=null;
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i],dx=b.x-a.x,dy=b.y-a.y;
    let enter=0,exit=1;
    outer: for(const clip of clips){
      if(Math.max(a.x,b.x)<clip.minX||Math.min(a.x,b.x)>clip.maxX||
        Math.max(a.y,b.y)<clip.minY||Math.min(a.y,b.y)>clip.maxY){enter=1;exit=0;break;}
      for(const {x,y,nx,ny} of clip.edges){
        const dist=(a.x-x)*nx+(a.y-y)*ny, delta=dx*nx+dy*ny;
        if(Math.abs(delta)<1e-12){if(dist< -1e-9){enter=1;exit=0;break outer;}continue;}
        const t=-dist/delta;
        if(delta>0)enter=Math.max(enter,t);else exit=Math.min(exit,t);
        if(enter>=exit)break outer;
      }
    }
    if(enter>=exit){run=null;continue;}
    const start=enter===0?a:{x:a.x+dx*enter,y:a.y+dy*enter};
    const end=exit===1?b:{x:a.x+dx*exit,y:a.y+dy*exit};
    if(near(start,end))continue;
    if(run&&near(run.at(-1),start))run.push(end);
    else {run=[start,end];visible.push(run);}
    if(exit<1)run=null;
  }
  return visible;
}
