const THRESHOLD=128;
function traceRings(alpha,width,height){
  const outside=(x,y)=>x<0||y<0||x>=width||y>=height||alpha[y*width+x]<THRESHOLD;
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
    if(area&&ring.length>=3){
      // Drop the arbitrary starting vertex if it sits on a straight edge.
      if(first===d)ring.shift();
      ring.push(ring[0]);rings.push({ring,area});
    }
  }
  return rings;
}

// Treat cutouts as full geometry: trace both windings, with holes first so
// the enclosing shape is still supported when its inner cuts are made.
export function traceAlphaContours(alpha,width,height){
  return traceRings(alpha,width,height).sort((a,b)=>Math.sign(a.area)-Math.sign(b.area)).map(o=>o.ring);
}

// Flood reachable transparent pixels before outlining. An opaque island
// inside a transparent hole is not part of the visible outside boundary.
export function traceSilhouette(alpha,width,height){
  if(!width||!height)return [];
  const size=width*height,mask=new Uint8Array(size).fill(255),queue=new Int32Array(size);
  let length=0,read=0;
  function enqueue(i){
    if(mask[i]===255&&alpha[i]<THRESHOLD){mask[i]=0;queue[length++]=i;}
  }
  for(let x=0;x<width;x++){enqueue(x);enqueue((height-1)*width+x);}
  for(let y=1;y<height-1;y++){enqueue(y*width);enqueue((y+1)*width-1);}
  while(read<length){
    const i=queue[read++],x=i%width,y=(i-x)/width;
    for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      if((dx||dy)&&x+dx>=0&&x+dx<width&&y+dy>=0&&y+dy<height)enqueue(i+dy*width+dx);
    }
  }
  return traceRings(mask,width,height).filter(o=>o.area>0).map(o=>o.ring);
}
export function readCanvasAlpha(ctx,width,height){
  const rgba=ctx.getImageData(0,0,width,height).data,alpha=new Uint8Array(width*height);
  for(let i=0;i<alpha.length;i++)alpha[i]=rgba[4*i+3];
  return alpha;
}
const recent=new Map(),MAX_IMAGE_DIM=768,MAX_CACHE=12;
export function loadImageAlphaContours(src){
  if(recent.has(src)){
    const loaded=recent.get(src);recent.delete(src);recent.set(src,loaded);return loaded;
  }
  const img=new Image();
  const promise=new Promise((resolve,reject)=>{
    img.onload=()=>{
      try{
        const ratio=Math.min(1,MAX_IMAGE_DIM/Math.max(img.naturalWidth,img.naturalHeight));
        const width=Math.max(1,Math.round(img.naturalWidth*ratio)),height=Math.max(1,Math.round(img.naturalHeight*ratio));
        const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('Image outline is unavailable.');
        ctx.drawImage(img,0,0,width,height);
        const alpha=readCanvasAlpha(ctx,width,height);
        resolve({width,height,rings:traceAlphaContours(alpha,width,height)});
      }catch(error){reject(error);}
    };
    img.onerror=()=>reject(Error('Artwork could not be decoded.'));
    img.src=src;
  });
  recent.set(src,promise);
  if(recent.size>MAX_CACHE)recent.delete(recent.keys().next().value);
  return promise;
}
