import {clipRegion,clipPolyline} from './clip-geometry.mjs';
import {isMaskShape,maskContent} from './design-masks.mjs';
import {loadImageAlphaContours} from './raster-outline.mjs';
import {normalizeProject,multiply,nodeMatrix} from './model.mjs';
import {sanitizeSVG,validateArtworkSource} from './io.mjs';
import {parsePath,roundedRectPath} from './vector.mjs';
import {textOutline,textGlyphs,glyphJob} from './text-outline.mjs';

export const JOB_DEFAULTS=Object.freeze({feed:600,power:200,spacing:.25,passes:1});
const MAX_POINTS=240000,MAX_PIXELS=2_000_000;
const identity=[1,0,0,1,0,0];
const p=(x,y)=>({x,y});
const apply=(m,q)=>p(m[0]*q.x+m[2]*q.y+m[4],m[1]*q.x+m[3]*q.y+m[5]);
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const fmt=n=>String(Number(n.toFixed(3)));
const num=(n,label,min,max)=>{if(!Number.isFinite(n)||n<min||n>max)throw Error(label+' must be between '+min+' and '+max+'.');return n;};
const arc=(cx,cy,rx,ry,a,b,n)=>Array.from({length:n+1},(_,i)=>{const t=a+(b-a)*i/n;return p(cx+rx*Math.cos(t),cy+ry*Math.sin(t));});
function primitives(n,m){
  const {w,h,type}=n,x=w/2,y=h/2;
  const scale=Math.max(Math.hypot(m[0],m[1]),Math.hypot(m[2],m[3]));
  const steps=r=>Math.min(700,Math.max(12,Math.ceil(Math.PI*2*Math.sqrt(r*scale/.15))));
  if(['rect','rectangle'].includes(type)){
    const r=Math.min(n.rx??2,x,y);
    if(!r)return [[p(-x,-y),p(x,-y),p(x,y),p(-x,y),p(-x,-y)]];
    return flattenSVGPath(roundedRectPath(-x,-y,w,h,r,n.cornerSmoothing??0),m);
  }
  if(['ellipse','circle'].includes(type))return [arc(0,0,x,y,0,2*Math.PI,steps(Math.max(x,y)))];
  if(type==='text'){const d=textOutline(n);if(d===null)throw Error('Some characters have no built-in outlines. Import an outlined SVG for this text.');return flattenSVGPath(d,m);}
  if(type==='line')return [[p(-x,y),p(x,-y)]];
  return null;
}
function nums(s){
  const tokens=String(s).trim().match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi)??[];
  if(String(s).replace(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi,'').replace(/[\s,]/g,''))throw Error('Unsupported SVG number or unit.');
  const result=tokens.map(Number);
  if(result.some(v=>!Number.isFinite(v)||Math.abs(v)>1e8))throw Error('Invalid SVG coordinate.');
  return result;
}
function transform(value){
  let m=identity;
  const parts=[...(value??'').matchAll(/([A-Za-z]+)\s*\(([^()]*)\)/g)];
  if((value??'').replace(/([A-Za-z]+)\s*\(([^()]*)\)/g,'').trim())throw Error('Unsupported SVG transform.');
  for(const [,name,args] of parts){
    const a=nums(args),[x,y=0]=a;
    const c=Math.cos(x*Math.PI/180),s=Math.sin(x*Math.PI/180);let t;
    if(name==='matrix'&&a.length===6)t=a;
    if(name==='translate'&&[1,2].includes(a.length))t=[1,0,0,1,x,y];
    if(name==='scale'&&[1,2].includes(a.length))t=[x,0,0,a[1]??x,0,0];
    if(name==='rotate'&&[1,3].includes(a.length)){
      const cx=a[1]??0,cy=a[2]??0;t=[c,s,-s,c,cx-c*cx+s*cy,cy-s*cx-c*cy];
    }
    if(!t)throw Error('Unsupported SVG transform: '+name);
    m=multiply(m,t);
  }
  return m;
}
const TAU=2*Math.PI;
const mod=(n,d)=>((n%d)+d)%d;

// SVG endpoint parameterization. Normalize undersized radii as the browser does,
// then sample in source coordinates; callers retain their normal board checks.
function arcPoints(from,to,rx,ry,degrees,large,sweep,m,remaining,viewport){
  if(gap(from,to)===0)return [];
  rx=Math.abs(rx);ry=Math.abs(ry);
  if(!rx||!ry)return [to];
  const phi=(degrees%360)*Math.PI/180,c=Math.cos(phi),s=Math.sin(phi);
  const x=(from.x-to.x)/2,y=(from.y-to.y)/2;
  const u=c*x+s*y,v=-s*x+c*y;
  const grow=Math.max(1,Math.hypot(u/rx,v/ry));
  rx*=grow;ry*=grow;
  const U=u/rx,V=v/ry,den=U*U+V*V;
  if(den===0||![rx,ry,den].every(Number.isFinite))throw Error('SVG arc exceeds numeric limits.');
  const k=(large===sweep?-1:1)*Math.sqrt(Math.max(0,1/den-1));
  const cxp=k*rx*V,cyp=-k*ry*U;
  const cx=c*cxp-s*cyp+(from.x+to.x)/2,cy=s*cxp+c*cyp+(from.y+to.y)/2;
  const ax=rx*c,ay=rx*s,bx=-ry*s,by=ry*c;
  const start=Math.atan2(V-cyp/ry,U-cxp/rx);
  const end=Math.atan2(-V-cyp/ry,-U-cxp/rx);
  const span=sweep?mod(end-start,TAU):mod(start-end,TAU);
  const sx=m[0]*ax+m[2]*ay,sy=m[1]*ax+m[3]*ay;
  const tx=m[0]*bx+m[2]*by,ty=m[1]*bx+m[3]*by;
  const radius=Math.hypot(sx,sy)+Math.hypot(tx,ty);
  const steps=Math.max(4,Math.ceil(span*Math.max(radius/1.1,Math.sqrt(radius/.08))));
  if(!Number.isFinite(steps)||steps+12>remaining)throw Error('SVG arc exceeds output limits.');
  const cuts=Array.from({length:steps-1},(_,i)=>(i+1)*span/steps);
  // Include extrema so the preview and limits cannot depend on tessellation phase.
  const matrices=[[ax,bx],[ay,by],[sx,tx],[sy,ty]];
  if(viewport)matrices.push(
    [viewport[0]*ax+viewport[2]*ay,viewport[0]*bx+viewport[2]*by],
    [viewport[1]*ax+viewport[3]*ay,viewport[1]*bx+viewport[3]*by]
  );
  for(const [a,b] of matrices){
    const t=Math.atan2(b,a);
    for(const angle of [t,t+Math.PI]){
      const d=sweep?mod(angle-start,TAU):mod(start-angle,TAU);
      if(d>1e-10&&d<span-1e-10)cuts.push(d);
    }
  }
  cuts.sort((a,b)=>a-b);
  return cuts.map(d=>{
    const t=start+(sweep?d:-d);
    return p(cx+ax*Math.cos(t)+bx*Math.sin(t),cy+ay*Math.cos(t)+by*Math.sin(t));
  }).concat(to);
}

export function flattenSVGPath(s,m=identity,viewport=null){
  const all=[];let out,q=p(0,0),sub=q,used=0;
  const add=coord=>{if(!out)throw Error('SVG path must start with M.');if(++used>MAX_POINTS)throw Error('SVG path exceeds output limits.');out.push(coord);q=coord;};
  for(const segment of parsePath(s)){
    const [x,y,a,b,c,d,e]=segment.values;
    if(segment.type==='M'){sub=q=p(x,y);all.push(out=[q]);}
    else if(segment.type==='Z')add(sub);
    else if(segment.type==='L')add(p(x,y));
    else if(segment.type==='A'){
      for(const point of arcPoints(q,p(d,e),x,y,a,b,c,m,MAX_POINTS-used,viewport))add(point);
    }else{
      const start=q,first=p(x,y),second=segment.type==='C'?p(a,b):null,end=second?p(c,d):p(a,b);
      const lerp=(f,g,t)=>p(f.x+(g.x-f.x)*t,f.y+(g.y-f.y)*t);
      const knots=[start,first,...second?[second]:[],end], world=knots.map(v=>apply(m,v));
      const length=world.slice(1).reduce((sum,v,i)=>sum+gap(world[i],v),0);
      const steps=Math.max(9,Math.ceil(length/1.1));
      if(!Number.isFinite(steps)||steps+12>MAX_POINTS-used)throw Error('SVG path exceeds output limits.');
      const cuts=new Set(Array.from({length:steps},(_,i)=>(i+1)/steps));
      for(const coordinates of [knots,world,...viewport?[knots.map(v=>apply(viewport,v))]:[]])for(const axis of ['x','y']){
        const [a,b,c,d]=coordinates.map(q=>q[axis]);
        const insert=t=>{if(t>0&&t<1)cuts.add(t);};
        if(!second)insert((a-b)/(a-2*b+c));
        else{
          const aa=-a+3*b-3*c+d,bb=2*(a-2*b+c),cc=b-a;
          if(!aa)insert(-cc/bb);
          else{
            const disc=bb*bb-4*aa*cc;
            if(disc>=0){insert((-bb-Math.sqrt(disc))/(2*aa));insert((-bb+Math.sqrt(disc))/(2*aa));}
          }
        }
      }
      for(const t of [...cuts].sort((a,b)=>a-b)){
        const u=lerp(start,first,t),v=lerp(first,second??end,t);
        add(t===1?end:second?lerp(lerp(u,v,t),lerp(v,lerp(second,end,t),t),t):lerp(u,v,t));
      }
    }
  }
  return all.filter(a=>a.length>1);
}
function xmlSource(src){
  const prefix='data:image/svg+xml;base64,';
  if(!src.startsWith(prefix))throw Error('SVG must be embedded.');
  return new TextDecoder().decode(Uint8Array.from(atob(src.slice(prefix.length)),x=>x.charCodeAt(0)));
}
function vectorSVG(n,m){
  const safe=sanitizeSVG(xmlSource(n.src));
  const root=new DOMParser().parseFromString(safe.xml,'image/svg+xml').documentElement;
  const box=nums(root.getAttribute('viewBox'));
  const rw=Number(root.getAttribute('width')),rh=Number(root.getAttribute('height'));
  const aspect=(root.getAttribute('preserveAspectRatio')??'xMidYMid meet').trim().split(/\s+/);
  let sx=rw/box[2],sy=rh/box[3],dx=0,dy=0;
  if(aspect[0]!=='none'){
    sx=sy=aspect.includes('slice')?Math.max(sx,sy):Math.min(sx,sy);
    dx=(rw-box[2]*sx)*(aspect[0].includes('xMax')?1:aspect[0].includes('xMid')?.5:0);
    dy=(rh-box[3]*sy)*(aspect[0].includes('YMax')?1:aspect[0].includes('YMid')?.5:0);
  }
  const base=multiply(m,[sx*n.w/rw,0,0,sy*n.h/rh,(-box[0]*sx+dx)*n.w/rw-n.w/2,(-box[1]*sy+dy)*n.h/rh-n.h/2]);
  const det=m[0]*m[3]-m[1]*m[2];
  if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw Error('SVG artwork transform is singular.');
  const inverse=multiply([m[3]/det,-m[1]/det,-m[2]/det,m[0]/det,0,0],[1,0,0,1,-m[4],-m[5]]);
  const result=[];let count=0;
  function walk(e,ancestor,inheritedVisibility='visible'){
    if(e.getAttribute('display')==='none'||Number(e.getAttribute('opacity')??1)===0)return;
    const visibility=e.getAttribute('visibility')??inheritedVisibility;
    if(['defs','title','desc','linearGradient','radialGradient','stop','symbol'].includes(e.localName))return;
    if(['clip-path','mask','marker-start','marker-mid','marker-end'].some(k=>e.hasAttribute(k)))throw Error('Clips, masks and markers are not supported for vector jobs. Flatten the SVG first or engrave it.');
    const at=multiply(ancestor,transform(e.getAttribute('transform')));
    if(e.localName==='g'||e===root){for(const c of e.children)walk(c,at,visibility);return;}
    if(visibility==='hidden'||visibility==='collapse')return;
    const viewport=multiply(inverse,at);
    const get=(k,fallback=0)=>{const val=e.getAttribute(k);if(val===null)return fallback;const values=nums(val);if(values.length!==1)throw Error('Unsupported SVG length.');return values[0];};
    let paths;
    if(e.localName==='path')paths=flattenSVGPath(e.getAttribute('d')??'',at,viewport);
    else if(e.localName==='line')paths=[[p(get('x1'),get('y1')),p(get('x2'),get('y2'))]];
    else if(['polyline','polygon'].includes(e.localName)){
      const flat=nums(e.getAttribute('points')??'');
      if(flat.length<4||flat.length%2)throw Error('Unsupported SVG polygon.');
      const pts=Array.from({length:flat.length/2},(_,i)=>p(flat[i*2],flat[i*2+1]));
      if(e.localName==='polygon')pts.push(pts[0]);
      paths=[pts];
    }else if(['rect','ellipse','circle'].includes(e.localName)){
      const rect=e.localName==='rect',cx=rect?get('x')+get('width')/2:get('cx'),cy=rect?get('y')+get('height')/2:get('cy');
      const w=rect?get('width'):get('rx',get('r'))*2,h=rect?get('height'):get('ry',get('r'))*2;
      if(w<=0||h<=0)return;
      if(rect){
        const x=cx-w/2,y=cy-h/2,rx=Math.min(w/2,get('rx',get('ry'))),ry=Math.min(h/2,get('ry',get('rx')));
        if(rx<0||ry<0)throw Error('SVG corner radii cannot be negative.');
        paths=!rx||!ry?[[p(x,y),p(x+w,y),p(x+w,y+h),p(x,y+h),p(x,y)]]
          : flattenSVGPath(`M ${x+rx} ${y} H ${x+w-rx} A ${rx} ${ry} 0 0 1 ${x+w} ${y+ry}
            V ${y+h-ry} A ${rx} ${ry} 0 0 1 ${x+w-rx} ${y+h} H ${x+rx}
            A ${rx} ${ry} 0 0 1 ${x} ${y+h-ry} V ${y+ry} A ${rx} ${ry} 0 0 1 ${x+rx} ${y} Z`,at,viewport);
      }else paths=primitives({type:'ellipse',w,h},at).map(points=>points.map(q=>p(q.x+cx,q.y+cy)));
    }else throw Error('SVG vector jobs do not support '+e.localName+'. Convert it to paths or engrave the SVG.');
    for(const points of paths){
      count+=points.length;
      if(count>MAX_POINTS)throw Error('Vector job exceeds the output limit.');
      result.push(points.map(q=>apply(at,q)));
    }
  }
  walk(root,base);
  for(const path of result)for(const q of path){
    const x=q.x-m[4],y=q.y-m[5],localX=(m[3]*x-m[2]*y)/det,localY=(m[0]*y-m[1]*x)/det;
    if(Math.abs(localX)>n.w/2+.00001||Math.abs(localY)>n.h/2+.00001)
      throw Error('A vector path would be clipped by its SVG viewport. Crop or flatten the SVG before using Cut or Score.');
  }
  return result;
}
function box(points){
  let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const {x,y} of points){
    minX=Math.min(minX,x); minY=Math.min(minY,y);
    maxX=Math.max(maxX,x); maxY=Math.max(maxY,y);
  }
  return {minX,minY,maxX,maxY};
}
function decode(src){return new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=()=>reject(Error('Artwork could not be decoded.'));im.src=src;});}
async function imageOutline(node,m,budget){
  const {width:w,height:h,rings}=await loadImageAlphaContours(await validateArtworkSource(node.src,'image'));
  if(w*h>budget.remaining)throw Error('Image outline exceeds the raster limit.');
  budget.remaining-=w*h;
  if(!rings.length)throw Error('Image has no visible outline.');
  return rings.map(ring=>ring.map(q=>apply(m,p((q.x/w-.5)*node.w,(q.y/h-.5)*node.h))));
}
async function scan(node,m,spacing,power,bounds,append,budget,clips){
  const stroke=node.appearance==='fill'&&node.type!=='line'?0:(node.strokeWidth??.7)/2;
  const x=node.w/2+stroke,y=node.h/2+stroke;
  const b=box([p(-x,-y),p(x,-y),p(x,y),p(-x,y)].map(q=>apply(m,q)));
  for(const clip of clips){
    b.minX=Math.max(b.minX,clip.minX);b.maxX=Math.min(b.maxX,clip.maxX);
    b.minY=Math.max(b.minY,clip.minY);b.maxY=Math.min(b.maxY,clip.maxY);
  }
  if(clips.length&&(b.minX>=b.maxX||b.minY>=b.maxY))return;
  bounds(b);
  const w=Math.max(1,Math.ceil((b.maxX-b.minX)/spacing)),h=Math.max(1,Math.ceil((b.maxY-b.minY)/spacing));
  if(w>4096||h>4096||w*h>budget.remaining)throw Error('Engraving exceeds the raster limit. Increase line spacing or reduce the artwork size.');
  budget.remaining-=w*h;
  const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
  const paint=canvas.getContext('2d',{willReadFrequently:true});if(!paint)throw Error('Canvas rasterization is unavailable.');
  const sx=w/(b.maxX-b.minX||spacing),sy=h/(b.maxY-b.minY||spacing);
  paint.setTransform(sx*m[0],sy*m[1],sx*m[2],sy*m[3],sx*(m[4]-b.minX),sy*(m[5]-b.minY));
  paint.globalAlpha=node.opacity??1;
  if(node.type==='svg'||node.type==='image'){
    const src=await validateArtworkSource(node.src,node.type);
    paint.drawImage(await decode(src),-node.w/2,-node.h/2,node.w,node.h);
  }else if(node.type==='text'&&textOutline(node)===null){
    const lines=(node.text??'Text').split('\n').slice(0,40), lineH=node.h/Math.max(1,lines.length);
    paint.textAlign='center';paint.lineJoin='round';paint.lineWidth=node.strokeWidth??.7;
    paint.font='650 '+lineH*.88+'px '+(['sans-serif','serif','monospace'].includes(node.font)?node.font:'sans-serif');
    for(const [i,t] of lines.entries()){
      const measured=paint.measureText(t).width;if(!measured)continue;
      paint.save();paint.scale(node.w/measured,1);
      const baseline=-node.h/2+lineH*(i+.73);
      if(node.appearance!=='outline'&&node.fill!=='none'){paint.fillStyle=node.fill;paint.fillText(t,0,baseline);}
      if(node.appearance!=='fill'&&node.stroke!=='none'){paint.strokeStyle=node.stroke;paint.strokeText(t,0,baseline);}
      paint.restore();
    }
  }else{
    const outline=new Path2D();
    const {w,h,type}=node;
    if(type==='text')outline.addPath(new Path2D(node.renderTextOutline??textOutline(node)));
    else if(type==='rect'||type==='rectangle')outline.addPath(new Path2D(roundedRectPath(-w/2,-h/2,w,h,node.rx??2,node.cornerSmoothing??0)));
    else if(type==='ellipse'||type==='circle')outline.ellipse(0,0,w/2,h/2,0,0,TAU);
    else if(type==='line'){outline.moveTo(-w/2,h/2);outline.lineTo(w/2,-h/2);}
    else throw Error('Unsupported engraved object.');
    paint.lineWidth=node.strokeWidth??.7;paint.lineJoin='round';paint.lineCap='round';
    if(node.appearance!=='outline'&&node.fill!=='none'&&type!=='line'){paint.fillStyle=node.fill;paint.fill(outline);}
    if((node.appearance!=='fill'||type==='line')&&node.stroke!=='none'){paint.strokeStyle=node.stroke;paint.stroke(outline);}
  }
  const data=paint.getImageData(0,0,w,h).data;
  const {contrast=0,brightness=0,invert=false,threshold=0}=node.raster??{};
  const factor=1+contrast/100,offset=.5+brightness/100;
  for(let row=0;row<h;row++){
    const yy=b.minY+(row+.5)/sy,reverse=row%2===1;
    let start=0,old=0;
    for(let i=0;i<=w;i++){
      const index=(row*w+(reverse?w-1-i:i))*4;
      let tone=0;
      if(i<w){
        let lum=(.2126*data[index]+.7152*data[index+1]+.0722*data[index+2])/255;
        lum=(lum-.5)*factor+offset;
        if(invert)lum=1-lum;
        lum=Math.max(0,Math.min(1,lum));
        if(threshold>0)lum=lum*255>=threshold?1:0;
        tone=(1-lum)*data[index+3]/255;
      }
      const current=Math.round(Math.round(tone*15)*power/15);
      if(old!==current){
        if(old){
          const xx=k=>b.minX+(reverse?w-k:k)/sx;
          append([p(xx(start),yy),p(xx(i),yy)],old,'engrave');
        }
        start=i;old=current;
      }
    }
  }
}


export async function planJob(source,option={}){
  const doc=normalizeProject(source),o={...JOB_DEFAULTS,...option};
  const maxS=num(o.maxS??1000,'Maximum S',1,100000);
  const settingsFor=(values,label='')=>{
    const feed=num(values.feed,label+'Feed',1,50000),power=num(values.power,label+'Power',1,maxS);
    const spacing=num(values.spacing,label+'Line spacing',.02,10),passes=num(values.passes,label+'Passes',1,16);
    if(!Number.isInteger(passes))throw Error(label+'Passes must be a whole number.');
    return {feed,power,spacing,passes};
  };
  if(!o.operations)settingsFor(o);
  const settingsByMode=new Map();
  function forMode(mode){
    if(!settingsByMode.has(mode))settingsByMode.set(mode,settingsFor({...o,...o.operations?.[mode]},o.operations?mode[0].toUpperCase()+mode.slice(1)+' · ':''));
    return settingsByMode.get(mode);
  }
  const origin=o.origin??'top-left';
  if(!['top-left','bottom-left'].includes(origin))throw Error('Invalid origin.');
  if((o.offsetX??0)!==0||(o.offsetY??0)!==0)throw Error('Job offsets must be zero.');
  const budget={remaining:MAX_PIXELS}, paths=[],warnings=[];
  const extent={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
  let count=0;
  function check(b){
    if(!Object.values(b).every(Number.isFinite)||b.minX<-.00001||b.minY<-.00001||b.maxX>doc.width+.00001||b.maxY>doc.height+.00001)
      throw Error('Artwork exceeds the work area. Move or resize it before generating a job.');
  }
  function append(coords,s,mode,sourceKey,layerId=sourceKey){
    const inside=(n,limit)=>Math.max(0,Math.min(Math.floor(limit*1000)/1000,Number(fmt(n))));
    const points=coords.map(q=>p(inside(q.x,doc.width),inside(origin==='bottom-left'?doc.height-q.y:q.y,doc.height)))
      .filter((q,i,a)=>!i||gap(q,a[i-1])>.0001);
    if(points.length<2)return;
    for(const q of points){
      extent.minX=Math.min(extent.minX,q.x);extent.minY=Math.min(extent.minY,q.y);
      extent.maxX=Math.max(extent.maxX,q.x);extent.maxY=Math.max(extent.maxY,q.y);
    }
    const {feed,passes}=forMode(mode);
    count+=points.length*passes;
    if(count>MAX_POINTS)throw Error('Job output limit exceeded. Increase line spacing, reduce passes or simplify artwork.');
    paths.push({points,power:s,mode,feed,passes,sourceKey,layerId});
  }
  function appendClipped(coords,power,mode,id,layer,clips){
    for(const line of clipPolyline(coords,clips)){
      if(line.length<2)continue;
      check(box(line));
      append(line,power,mode,id,layer);
    }
  }
  async function visit(node,parent=identity,opacity=1,clips=[]){
    if(node.hidden||node.mode==='guide'||node.opacity===0||node.mode==='ignore'&&!(node.type==='text'&&Object.keys(node.textOperations??{}).length))return;
    const m=multiply(parent,nodeMatrix(node));
    if(node.type==='group'){
      let nested=clips;
      if(node.clipSource){
        const stencil=node.children.find(c=>c.id===node.clipSource);
        if(!isMaskShape(stencil))return; // Matches the empty design clip.
        const matrix=multiply(m,nodeMatrix(stencil));
        const round=stencil.type==='ellipse'||stencil.type==='circle';
        const scale=Math.max(Math.hypot(matrix[0],matrix[1]),Math.hypot(matrix[2],matrix[3]));
        const size=Math.max(stencil.w,stencil.h)/2;
        const steps=Math.min(2048,Math.max(32,4*Math.ceil(Math.PI/4*Math.sqrt(size*scale/.004))));
        const ring=round?arc(0,0,stencil.w/2,stencil.h/2,0,TAU,steps):primitives(stencil,matrix)[0];
        const region=clipRegion(ring.map(q=>apply(matrix,q)));
        if(region.empty)return;
        nested=[...clips,region];
      }
      for(const child of maskContent(node))await visit(child,m,opacity*(node.opacity??1),nested);
      return;
    }
    if(node.mode==='none')return;
    try{
      const mode=node.mode??'cut';
      if(node.type==='text'&&node.textOperations){
        const glyphs=textGlyphs(node);if(!glyphs)throw Error('Text outlines unavailable.');
        const steps=glyphs.flatMap(g=>glyphJob(node,g)).filter(x=>!['ignore','guide','none'].includes(x.mode));
        const fills=steps.filter(x=>x.mode==='engrave');
        if(fills.length){
          const {spacing,power}=forMode('engrave');
          await scan({...node,renderTextOutline:fills.map(x=>x.d).join(' '),opacity:opacity*(node.opacity??1)},m,spacing,power,check,(coords,power,mode)=>appendClipped(coords,power,mode,node.id,node.id,clips),budget,clips);
        }
        for(const step of steps.filter(x=>x.mode!=='engrave'))for(const line of flattenSVGPath(step.d,m).map(points=>points.map(q=>apply(m,q)))){
          appendClipped(line,forMode(step.mode).power,step.mode,node.id+'#'+step.key,node.id,clips);
        }
        return;
      }
      const {spacing,power}=forMode(mode);
      if(mode==='engrave'){
        await scan({...node,opacity:opacity*(node.opacity??1)},m,spacing,power,check,(coords,power,mode)=>appendClipped(coords,power,mode,node.id,node.id,clips),budget,clips);
        return;
      }
      let curves;
      if(node.type==='svg')curves=vectorSVG(node,m);
      else if(node.type==='image')curves=await imageOutline(node,m,budget);
      else curves=primitives(node,m)?.map(line=>line.map(q=>apply(m,q)));
      if(!curves)throw Error('Unsupported vector layer.');
      for(const line of curves){
        appendClipped(line,power,mode,node.id,node.id,clips);
      }
    }catch(error){throw Error(node.name+': '+error.message,{cause:error});}
  }
  for(const node of doc.items)await visit(node);
  if(!paths.length)throw Error('No job paths. Add visible artwork and select a machining mode.');
  const stage=(band,cut)=>{
    const priority=new Map((doc.layerOrder?.[band]??[]).map((id,i)=>[id,i]));
    return paths.filter(path=>(path.mode==='cut')===cut).sort((a,b)=>
      (priority.get(a.layerId)??Infinity)-(priority.get(b.layerId)??Infinity)||0);
  };
  const stages=[stage('engraving',false),stage('cut',true)],ordered=stages.flat();
  let length=0,rapid=0,seconds=0,operationCount=0,previous=p(0,0),lines=['M5','G21','G90','G94'];
  let armed=false;
  function emit(path){
    operationCount++;
    const first=path.points[0];
    const contiguous=armed&&path.mode==='engrave'&&gap(previous,first)<.0001;
    if(!contiguous){
      if(armed)lines.push('M5');
      rapid+=gap(previous,first);
      lines.push('G0 X'+fmt(first.x)+' Y'+fmt(first.y),'M4 S'+fmt(path.power));
      previous=first;armed=true;
    }
    for(let i=1;i<path.points.length;i++){
      const q=path.points[i];
      lines.push('G1 X'+fmt(q.x)+' Y'+fmt(q.y)+' F'+fmt(path.feed)+(contiguous&&i===1?' S'+fmt(path.power):''));
      const segmentLength=gap(previous,q);
      length+=segmentLength;seconds+=60*segmentLength/path.feed;previous=q;
    }
  }
  for(const stage of stages){
    for(let i=0;i<stage.length;){
      const first=stage[i];
      let j=i+1;
      while(j<stage.length&&stage[j].layerId===first.layerId&&stage[j].mode===first.mode)j++;
      for(let pass=0;pass<first.passes;pass++)for(let k=i;k<j;k++)emit(stage[k]);
      i=j;
    }
  }
  if(armed)lines.push('M5');
  if(lines.length>550_000)throw Error('Job exceeds the command limit.');
  return {gcode:lines.join('\n')+'\n',paths:ordered,warnings,bounds:extent,distance:length,rapidDistance:rapid,
    estimatedSeconds:seconds+60*rapid/1500,operationCount,
    maxFeed:Math.max(...Array.from(settingsByMode.values(),s=>s.feed))};
}
