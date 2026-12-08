import {normalizeProject,multiply,nodeMatrix} from './model.mjs';
import {sanitizeSVG,validateArtworkSource} from './io.mjs';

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
    const corners=[p(x-r,-y+r),p(x-r,y-r),p(-x+r,y-r),p(-x+r,-y+r)];
    const pts=corners.flatMap((c,i)=>arc(c.x,c.y,r,r,(i-1)*Math.PI/2,i*Math.PI/2,Math.ceil(steps(r)/4)));
    return [[...pts,pts[0]]];
  }
  if(['ellipse','circle'].includes(type))return [arc(0,0,x,y,0,2*Math.PI,steps(Math.max(x,y)))];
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
function pathData(s,m){
  const tokens=s.match(/[a-z]|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi)??[];
  if(s.replace(/[a-z]|[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi,'').replace(/[\s,]/g,'')||tokens.length>MAX_POINTS*2)throw Error('Invalid or overly complex SVG path.');
  const all=[];let out,q=p(0,0),sub=q,k=0,cmd='',previous='',control;
  const isCmd=a=>/^[a-z]$/i.test(a??'');
  const read=()=>{if(k>=tokens.length||isCmd(tokens[k]))throw Error('Incomplete SVG path.');return num(Number(tokens[k++]),'SVG coordinate',-1e8,1e8);};
  const add=coord=>{if(!out)throw Error('SVG path must start with M.');out.push(coord);q=coord;};
  let used=0;
  while(k<tokens.length){
    if(isCmd(tokens[k]))cmd=tokens[k++];
    const key=cmd.toUpperCase(),rel=key!==cmd;
    const xy=()=>p(read()+(rel?q.x:0),read()+(rel?q.y:0));
    if(key==='M'){sub=q=xy();all.push(out=[q]);cmd=rel?'l':'L';}
    else if(key==='Z'){add(sub);cmd='';}
    else if(key==='L')add(xy());
    else if(key==='H')add(p(read()+(rel?q.x:0),q.y));
    else if(key==='V')add(p(q.x,read()+(rel?q.y:0)));
    else if(['C','S','Q','T'].includes(key)){
      const a=q, reflected=control?p(2*a.x-control.x,2*a.y-control.y):a;
      const b=key==='S'?(['C','S'].includes(previous)?reflected:a):key==='T'?(['Q','T'].includes(previous)?reflected:a):xy();
      const c=['C','S'].includes(key)?xy():null,d=xy();
      const lerp=(f,g,t)=>p(f.x+(g.x-f.x)*t,f.y+(g.y-f.y)*t);
      const length=[a,b,...c?[c]:[],d].map(v=>apply(m,v)).reduce(([sum,last],v)=>[sum+(last?gap(last,v):0),v],[0,null])[0];
      const steps=Math.max(9,Math.ceil(length/1.1));
      if(steps>MAX_POINTS-used)throw Error('SVG path exceeds output limits.');
      used+=steps;
      for(let i=1;i<=steps;i++){
        const t=i/steps,u=lerp(a,b,t),v=lerp(b,c??d,t);
        add(c?lerp(lerp(u,v,t),lerp(v,lerp(c,d,t),t),t):lerp(u,v,t));
      }
      control=c??b;
    }else throw Error('Unsupported SVG path command '+(cmd||'(empty)')+'. Flatten curves/arcs or engrave the SVG as an image.');
    previous=key;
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
  const result=[];let count=0;
  function walk(e,ancestor){
    if(e.getAttribute('display')==='none'||Number(e.getAttribute('opacity')??1)===0)return;
    if(['defs','title','desc','linearGradient','radialGradient','stop','symbol'].includes(e.localName))return;
    if(['clip-path','mask','marker-start','marker-mid','marker-end'].some(k=>e.hasAttribute(k)))throw Error('Clips, masks and markers are not supported for vector jobs. Flatten the SVG first or engrave it.');
    const at=multiply(ancestor,transform(e.getAttribute('transform')));
    if(e.localName==='g'||e===root){for(const c of e.children)walk(c,at);return;}
    const get=(k,fallback=0)=>{const val=e.getAttribute(k);if(val===null)return fallback;const values=nums(val);if(values.length!==1)throw Error('Unsupported SVG length.');return values[0];};
    let paths;
    if(e.localName==='path')paths=pathData(e.getAttribute('d')??'',at);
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
      const rx=get('rx',get('ry'));
      if(rect&&get('ry',rx)!==rx)throw Error('Elliptically rounded SVG rectangles must be flattened for vector jobs.');
      paths=primitives({type:rect?'rect':'ellipse',w,h,rx},at).map(points=>points.map(q=>p(q.x+cx,q.y+cy)));
    }else throw Error('SVG vector jobs do not support '+e.localName+'. Convert it to paths or engrave the SVG.');
    for(const points of paths){
      count+=points.length;
      if(count>MAX_POINTS)throw Error('Vector job exceeds the output limit.');
      result.push(points.map(q=>apply(at,q)));
    }
  }
  walk(root,base);
  const det=m[0]*m[3]-m[1]*m[2];
  if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw Error('SVG artwork transform is singular.');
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
async function scan(node,m,spacing,power,bounds,append,budget){
  const stroke=node.appearance==='fill'&&node.type!=='line'?0:(node.strokeWidth??.7)/2;
  const x=node.w/2+stroke,y=node.h/2+stroke;
  const b=box([p(-x,-y),p(x,-y),p(x,y),p(-x,y)].map(q=>apply(m,q)));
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
  }else if(node.type==='text'){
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
    const outlines=primitives(node,m);if(!outlines)throw Error('Unsupported engraved object.');
    paint.beginPath();for(const line of outlines){paint.moveTo(line[0].x,line[0].y);for(const q of line.slice(1))paint.lineTo(q.x,q.y);}
    paint.lineWidth=node.strokeWidth??.7;
    if(node.appearance!=='outline'&&node.fill!=='none'&&node.type!=='line'){paint.fillStyle=node.fill;paint.fill();}
    if((node.appearance!=='fill'||node.type==='line')&&node.stroke!=='none'){paint.strokeStyle=node.stroke;paint.stroke();}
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
  const feed=num(o.feed,'Feed',1,50000),power=num(o.power,'Power',1,maxS);
  const spacing=num(o.spacing,'Line spacing',.02,10),passes=num(o.passes,'Passes',1,16);
  if(!Number.isInteger(passes))throw Error('Passes must be a whole number.');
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
  function append(coords,s,mode){
    const inside=(n,limit)=>Math.max(0,Math.min(Math.floor(limit*1000)/1000,Number(fmt(n))));
    const points=coords.map(q=>p(inside(q.x,doc.width),inside(origin==='bottom-left'?doc.height-q.y:q.y,doc.height)))
      .filter((q,i,a)=>!i||gap(q,a[i-1])>.0001);
    if(points.length<2)return;
    for(const q of points){
      extent.minX=Math.min(extent.minX,q.x);extent.minY=Math.min(extent.minY,q.y);
      extent.maxX=Math.max(extent.maxX,q.x);extent.maxY=Math.max(extent.maxY,q.y);
    }
    count+=points.length;
    if(count*passes>MAX_POINTS)throw Error('Job output limit exceeded. Increase line spacing, reduce passes or simplify artwork.');
    paths.push({points,power:s,mode});
  }
  async function visit(node,parent=identity,opacity=1){
    if(node.hidden||node.mode==='ignore'||node.mode==='guide'||node.opacity===0)return;
    const m=multiply(parent,nodeMatrix(node));
    if(node.type==='group'){
      for(const child of node.children)await visit(child,m,opacity*(node.opacity??1));
      return;
    }
    if(node.mode==='none')return;
    try{
      const mode=node.mode??'cut';
      if(mode==='engrave'){
        await scan({...node,opacity:opacity*(node.opacity??1)},m,spacing,power,check,append,budget);
        return;
      }
      let curves;
      if(node.type==='svg')curves=vectorSVG(node,m);
      else if(['text','image'].includes(node.type))throw Error('Text and photo layers must use Engrave mode.');
      else curves=primitives(node,m)?.map(line=>line.map(q=>apply(m,q)));
      if(!curves)throw Error('Unsupported vector layer.');
      for(const line of curves){
        for(const q of line)check({minX:q.x,minY:q.y,maxX:q.x,maxY:q.y});
        append(line,power,mode);
      }
    }catch(error){throw Error(node.name+': '+error.message,{cause:error});}
  }
  for(const node of doc.items)await visit(node);
  if(!paths.length)throw Error('No job paths. Add visible artwork and select a machining mode.');
  if(paths.some(path=>path.mode==='engrave'))warnings.push('Raster engraving uses 16 grayscale levels, the first image frame, and the specified line spacing.');
  const ordered=[...paths.filter(x=>x.mode!=='cut'),...paths.filter(x=>x.mode==='cut')];
  let length=0,rapid=0,previous=p(0,0),lines=['M5','G21','G90','G94'];
  let armed=false;
  for(let pass=0;pass<passes;pass++)for(const path of ordered){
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
      lines.push('G1 X'+fmt(q.x)+' Y'+fmt(q.y)+' F'+fmt(feed)+(contiguous&&i===1?' S'+fmt(path.power):''));
      length+=gap(previous,q);previous=q;
    }
  }
  if(armed)lines.push('M5');
  if(lines.length>550_000)throw Error('Job exceeds the command limit.');
  return {gcode:lines.join('\n')+'\n',paths:ordered,warnings,bounds:extent,distance:length,rapidDistance:rapid,
    estimatedSeconds:60*length/feed+60*rapid/1500,operationCount:ordered.length*passes};
}
