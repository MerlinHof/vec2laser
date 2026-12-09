// Trace only exterior silhouettes on the alpha mask. Transparent holes are
// intentionally not cut; they must be explicit paths in the design.
export function traceSilhouette(alpha,width,height){
  const outside=(x,y)=>x<0||y<0||x>=width||y>=height||alpha[y*width+x]<128;
  const stride=width+1, edges=new Map();
  function add(x,y,d){
    const from=y*stride+x;edges.set(from,(edges.get(from)??0)|(1<<d));
  }
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    if(outside(x,y))continue;
    if(outside(x,y-1))add(x,y,0);
    if(outside(x+1,y))add(x+1,y,1);
    if(outside(x,y+1))add(x+1,y+1,2);
    if(outside(x-1,y))add(x,y+1,3);
  }
  const steps=[1,stride,-1,-stride], rings=[];
  const point=index=>({x:index%stride,y:Math.floor(index/stride)});
  for(const [start,mask] of edges){
    let current=start,d=[0,1,2,3].find(k=>mask&(1<<k)),first=d,area=0;
    const ring=[point(start)];
    do{
      const bits=edges.get(current)&~(1<<d);
      if(bits)edges.set(current,bits);else edges.delete(current);
      const next=current+steps[d], a=point(current), b=point(next);
      area+=a.x*b.y-b.x*a.y;
      current=next;
      if(current===start)break;
      const choices=edges.get(current);
      const direction=[(d+1)%4,d,(d+3)%4,(d+2)%4].find(k=>choices&(1<<k));
      if(direction===undefined)throw Error('Could not trace a closed image outline.');
      if(direction!==d)ring.push(b);
      d=direction;
    }while(true);
    if(area>0&&ring.length>=3){
      // Drop the arbitrary starting vertex if it sits on a straight edge.
      if(first===d)ring.shift();
      ring.push(ring[0]);rings.push(ring);
    }
  }
  return rings;
}
