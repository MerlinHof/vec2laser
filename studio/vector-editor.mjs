import {sanitizeSVG} from './io.mjs';
import {parsePath,serializePath,individualSegments,roundPolyline,straightCornerIndexes,roundedRectPath} from './vector.mjs';

const NS='http://www.w3.org/2000/svg';
function asURI(xml){
  const bytes=new TextEncoder().encode(xml);
  let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return 'data:image/svg+xml;base64,'+btoa(raw);
}
function readSVG(src){
  const bytes=Uint8Array.from(atob(src.substring(src.indexOf(',')+1)),c=>c.charCodeAt(0));
  return new DOMParser().parseFromString(sanitizeSVG(new TextDecoder().decode(bytes)).xml,'image/svg+xml').documentElement;
}
// Keep each inline drawing's local SVG definitions independent.
export function namespaceVectorIds(root){
  const prefix='vec-'+crypto.randomUUID().slice(0,12)+'-';
  for(const n of [root,...root.querySelectorAll('*')]){
    if(n.id)n.id=prefix+n.id;
    for(const a of [...n.attributes]){
      const v=a.value.replace(/url\(\s*#([^\s)]+)\s*\)/g,(_,id)=>'url(#'+prefix+id+')');
      if(a.name==='href'&&v.startsWith('#'))n.setAttribute('href','#'+prefix+v.slice(1));
      else if(v!==a.value)n.setAttribute(a.name,v);
    }
  }
  return root;
}
export function inlineVectorSource(src){return namespaceVectorIds(document.importNode(readSVG(src),true));}
const SPLIT_TAGS=new Set(['path','rect','circle','ellipse','line','polygon','polyline','text']);
const SPLIT_METADATA=new Set(['defs','title','desc']);
const SPLIT_EFFECTS=['clip-path','mask','marker-start','marker-mid','marker-end'];

// Split visible primitives into independent documents without approximating
// coordinates. Copy each primitive's ancestor chain, including the SVG root,
// so its viewBox, inherited paint and transforms still match the original.
export function splitVectorSource(src){return splitSource(src,false);}
export function splitPathSegments(src){return splitSource(src,true);}
function splitSource(src,segments){
  const root=readSVG(src), serializer=new XMLSerializer(), parts=[];
  let bytes=0;
  function verify(node){
    if(node.hasAttribute('href')||SPLIT_EFFECTS.some(key=>node.hasAttribute(key)&&node.getAttribute(key)!=='none')
      ||[...node.attributes].some(a=>/url\s*\(/i.test(a.value)))
      throw Error('Remove shared fills, clips, masks, markers, or references before separating this SVG.');
  }
  function visit(node,ancestors){
    if(SPLIT_METADATA.has(node.localName))return;
    verify(node);
    if(node.localName==='g'||node===root){
      if(Number(node.getAttribute('opacity')??1)!==1)
        throw Error('Flatten group opacity before separating this SVG.');
      for(const child of node.children)visit(child,[...ancestors,node]);
      return;
    }
    if(!SPLIT_TAGS.has(node.localName))throw Error('Convert SVG '+node.localName+' elements to paths before separating this SVG.');
    for(const child of node.querySelectorAll('*'))verify(child);
    const label=node.id||node.querySelector('title')?.textContent?.trim()||node.localName;
    let elements=[node];
    if(segments&&node.localName==='path'){
      elements=individualSegments(parsePath(node.getAttribute('d')??'')).map(d=>{
        const path=node.cloneNode(false);
        for(const key of ['stroke-dasharray','stroke-dashoffset','fill-opacity','stroke-opacity','opacity'])path.removeAttribute(key);
        path.setAttribute('d',serializePath(d));path.setAttribute('fill','none');path.setAttribute('stroke','#202a28');path.setAttribute('stroke-width','1');
        return path;
      });
    }else if(segments&&node.localName!=='line')throw Error('Convert shapes and live text to outline paths before separating their individual segments.');
    for(const element of elements){
      if(parts.length>=96)throw Error('This SVG has more than 96 elements or segments. Split it into smaller drawings first.');
      const clone=ancestors[0].cloneNode(false);
      let at=clone;
      for(const parent of ancestors.slice(1)){
        const wrapper=parent.cloneNode(false);at.append(wrapper);at=wrapper;
      }
      at.append(element.cloneNode(true));
      const xml=serializer.serializeToString(clone);
      bytes+=new TextEncoder().encode(xml).length;
      if(bytes>4_000_000)throw Error('The separated artwork would be too large.');
      parts.push({name:(label+' '+(parts.length+1)).slice(0,120),src:asURI(xml)});
    }
  }
  visit(root,[]);
  if(parts.length<2)throw Error('This SVG needs at least two separate elements. A compound path is kept together.');
  return parts;
}
const EDITABLE='path,rect,circle,ellipse,line,polygon,polyline';
const EXCLUDED='defs,clipPath,mask,marker,symbol,pattern';
export function vectorElements(root){
  return Array.from(root.querySelectorAll(EDITABLE)).filter(el=>!el.closest(EXCLUDED));
}
const xml=node=>new XMLSerializer().serializeToString(node);
const encode=root=>asURI(sanitizeSVG(xml(root)).xml);
const numeric=(el,key,fallback=0)=>{
  const raw=el.getAttribute(key);
  if(raw===null)return fallback;
  if(!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw))throw Error('Convert SVG element lengths to plain numbers first.');
  return Number(raw);
};
export function elementCommands(node){
  const n=(key,fallback)=>numeric(node,key,fallback),name=node.localName;
  let d;
  if(name==='path')d=node.getAttribute('d');
  else if(name==='line')d=`M ${n('x1')} ${n('y1')} L ${n('x2')} ${n('y2')}`;
  else if(name==='rect'){
    const x=n('x'),y=n('y'),w=n('width'),h=n('height'),rx=n('rx',n('ry'));
    d=roundedRectPath(x,y,w,h,rx);
  }else if(name==='polygon'||name==='polyline'){
    const points=(node.getAttribute('points')??'').match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi)??[];
    if(points.length<4||points.length%2)throw Error('This vector has an invalid point list.');
    d='M '+points.join(' ')+(name==='polygon'?' Z':'');
  }else if(name==='circle'||name==='ellipse'){
    const x=n('cx'),y=n('cy'),rx=n('rx',n('r')),ry=n('ry',n('r'));
    d=`M ${x-rx} ${y} A ${rx} ${ry} 0 0 1 ${x+rx} ${y} A ${rx} ${ry} 0 0 1 ${x-rx} ${y} Z`;
  }
  if(!d)throw Error('Select an SVG path or shape to edit its points.');
  return parsePath(d);
}
const GEOMETRY=new Set('d points x y width height rx ry x1 x2 y1 y2 cx cy r'.split(' '));
function replacePath(node,commands){
  const path=node.ownerDocument.createElementNS(NS,'path');
  for(const a of node.attributes)if(!GEOMETRY.has(a.name))path.setAttribute(a.name,a.value);
  path.setAttribute('d',serializePath(commands));
  node.replaceWith(path);
}
export function updateVectorPath(src,index,commands){
  const root=readSVG(src),node=vectorElements(root)[index];
  if(!node)throw Error('The original vector is no longer available.');
  replacePath(node,commands);
  return encode(root);
}
export function vectorGeometry(src){
  return vectorElements(readSVG(src)).map(node=>{
    try{return elementCommands(node);}catch{return null;}
  });
}
const roundable=commands=>straightCornerIndexes(commands).length>0;
export function vectorCanRound(src){
  return vectorGeometry(src).some(roundable);
}
export function roundVectorSource(source,radius,smoothing,nodeW,nodeH,overrides){
  if(!radius&&!Object.values(overrides??{}).some(r=>r>0))return source;
  const root=readSVG(source);
  const vw=Number(root.getAttribute('width')),vh=Number(root.getAttribute('height'));
  for(const [index,el] of vectorElements(root).entries()){
    try{
      const commands=elementCommands(el);
      if(!roundable(commands))continue;
      // Preserve source coordinates. Resolve the world-to-local scale from the
      // original viewport plus any ordinary SVG scale transforms.
      const factor=Math.min(nodeW/vw,nodeH/vh);
      const box=root.getAttribute('viewBox').split(/[ ,]+/).map(Number);
      let matrix=new DOMMatrix();
      for(let cur=el;cur&&cur!==root;cur=cur.parentElement){
        const copy=document.importNode(cur,false);
        const t=copy.transform?.baseVal;
        let local=new DOMMatrix();
        for(let i=0;t&&i<t.numberOfItems;i++)local=local.multiply(t.getItem(i).matrix);
        matrix=local.multiply(matrix);
      }
      const localScale=Math.max(Math.hypot(matrix.a,matrix.b),Math.hypot(matrix.c,matrix.d))*
        Math.min(vw/box[2],vh/box[3])*factor;
      if(!(localScale>0))continue;
      replacePath(el,roundPolyline(commands,radius/localScale,smoothing,i=>
        (overrides?.[index+'.'+i]??radius)/localScale));
    }catch{/* Leave ineligible SVG elements unchanged. */}
  }
  return encode(root);
}
export function pathToArtwork(commands,{fill='#164f84',stroke='#123c69',strokeWidth=.7}={}){
  const coords=commands.flatMap(({type,values})=>type==='Z'?[]:type==='A'?[values.slice(-2)]:Array.from({length:values.length/2},(_,i)=>values.slice(i*2,i*2+2)));
  const xs=coords.map(p=>p[0]),ys=coords.map(p=>p[1]),pad=Math.max(strokeWidth,.25);
  const x=Math.min(...xs)-pad,y=Math.min(...ys)-pad,w=Math.max(1,Math.max(...xs)+pad-x),h=Math.max(1,Math.max(...ys)+pad-y);
  const root=document.createElementNS(NS,'svg');
  for(const [key,value] of Object.entries({width:w,height:h,viewBox:`${x} ${y} ${w} ${h}`}))root.setAttribute(key,value);
  const path=root.ownerDocument.createElementNS(NS,'path'),closed=commands.at(-1)?.type==='Z';
  for(const [key,value] of Object.entries({d:serializePath(commands),fill:closed?fill:'none',stroke,'stroke-width':strokeWidth,'stroke-linecap':'round','stroke-linejoin':'round'}))path.setAttribute(key,value);
  root.append(path);
  return {x:x+w/2,y:y+h/2,w,h,src:encode(root)};
}
