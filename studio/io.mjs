const SVG_NS='http://www.w3.org/2000/svg';
const XLINK_NS='http://www.w3.org/1999/xlink';
export const MAX_ARTWORK_BYTES=12*1024*1024;
const MAX_SVG_BYTES=2*1024*1024,MAX_SIDE=8192,MAX_PIXELS=24_000_000;
const elements=new Set('svg g defs path rect circle ellipse line polyline polygon text tspan title desc symbol use linearGradient radialGradient stop clipPath mask pattern marker'.split(' '));
const attrs=new Set('id x y x1 y1 x2 y2 x3 y3 width height rx ry r cx cy fx fy fr d points viewBox preserveAspectRatio transform opacity fill-opacity stroke-opacity fill-rule clip-rule stroke-width stroke-linecap stroke-linejoin stroke-miterlimit stroke-dasharray stroke-dashoffset vector-effect display visibility gradientUnits gradientTransform spreadMethod offset clipPathUnits maskUnits maskContentUnits patternUnits patternContentUnits patternTransform markerUnits markerWidth markerHeight refX refY orient text-anchor dominant-baseline alignment-baseline dx dy rotate textLength lengthAdjust font-family font-weight font-style font-size letter-spacing word-spacing'.split(' '));
const paints=new Set(['fill','stroke','stop-color','color']);
const effects=new Set(['clip-path','mask','marker-start','marker-mid','marker-end']);
const identifier='[A-Za-z_][A-Za-z0-9_.:-]{0,127}';
const fragment=new RegExp('^#'+identifier+'$');
const localPaint=new RegExp('^url\\(\\s*#'+identifier+'\\s*\\)$','i');
const plainPaint=/^(?:[a-zA-Z]+|#[\da-fA-F]{3,8}|(?:rgba?|hsla?)\([\d.,%+\-\s/degturnrad]+\))$/i;
const ordinary=/^[\w .,+\-()%/#:'"]*$/u;

export function sanitizeSVG(xml){
  if(typeof xml!=='string'||new Blob([xml]).size>MAX_SVG_BYTES)throw Error('SVG artwork must be under 2 MB.');
  if(/<!\s*(?:DOCTYPE|ENTITY)/i.test(xml))throw Error('SVG documents with custom entities are not supported.');
  const document=new DOMParser().parseFromString(xml,'image/svg+xml'),root=document.documentElement;
  if(root.localName!=='svg'||root.namespaceURI!==SVG_NS||document.querySelector('parsererror'))
    throw Error('This file is not a valid SVG. Export it again as plain SVG.');
  const clean=document.implementation.createDocument(SVG_NS,'svg');
  let count=0;
  const idPattern=new RegExp('^'+identifier+'$');
  const inlineStyle=new Set(['opacity','fill-opacity','stroke-opacity','fill-rule','clip-rule','stroke-width',
    'stroke-linecap','stroke-linejoin','stroke-miterlimit','stroke-dasharray','stroke-dashoffset','display','visibility',
    'font-family','font-size','font-weight','font-style','text-anchor','dominant-baseline','letter-spacing','word-spacing',
    'vector-effect','stop-opacity']);
  function attribute(target,k,v){
    if(paints.has(k)){
      if(plainPaint.test(v)||localPaint.test(v))target.setAttribute(k,v);
    }else if(effects.has(k)){
      if(v==='none'||localPaint.test(v))target.setAttribute(k,v);
    }else if((attrs.has(k)||inlineStyle.has(k))&&ordinary.test(v)&&!/url\s*\(/i.test(v)&&
      (k!=='id'||idPattern.test(v)))target.setAttribute(k,v);
  }
  function copy(source,target,depth){
    if(++count>12000||depth>64)throw Error('This SVG is too complex to import.');
    for(const a of source.attributes){
      const k=a.localName,v=a.value.trim();
      if(k==='href'&&(a.namespaceURI===null||a.namespaceURI===XLINK_NS)){
        if(fragment.test(v)&&['use','linearGradient','radialGradient','pattern'].includes(source.localName))target.setAttribute('href',v);
      }else if(a.namespaceURI===null&&k!=='style')attribute(target,k,v);
    }
    // Preserve ordinary editor-exported styling as presentation attributes,
    // never retaining a CSS parser context or arbitrary declaration names.
    for(const declaration of (source.getAttribute('style')??'').split(';')){
      const colon=declaration.indexOf(':');
      if(colon<1)continue;
      const name=declaration.slice(0,colon).trim().toLowerCase();
      if(paints.has(name)||effects.has(name)||inlineStyle.has(name))attribute(target,name,declaration.slice(colon+1).trim());
    }
    for(const child of source.childNodes){
      if((child.nodeType===3||child.nodeType===4)&&['text','tspan','title','desc'].includes(source.localName))
        target.append(clean.createTextNode(child.nodeValue));
      else if(child.nodeType===1&&child.namespaceURI===SVG_NS&&elements.has(child.localName)){
        const node=clean.createElementNS(SVG_NS,child.localName);
        target.append(node);copy(child,node,depth+1);
      }
    }
  }
  copy(root,clean.documentElement,0);
  // Canonicalize the image viewport before a browser decodes it; SVG is a
  // vector source, so this preserves geometry without allocating huge bitmaps.
  // Bound expansion of local clones and reject cyclic reference graphs.
  // A tiny source can otherwise describe an enormous expanded drawing.
  const byId=new Map(Array.from(clean.querySelectorAll('[id]'),n=>[n.getAttribute('id'),n]));
  let expanded=0;
  function expand(node,stack,depth){
    if(++expanded>40_000||depth>72||stack.has(node))throw Error('This SVG has overly complex or circular references.');
    const next=new Set(stack).add(node);
    const href=node.getAttribute('href');
    if(href&&byId.has(href.slice(1)))expand(byId.get(href.slice(1)),next,depth+1);
    for(const attr of [...paints,...effects]){
      const v=node.getAttribute(attr);
      if(!v||!localPaint.test(v))continue;
      const id=v.slice(v.indexOf('#')+1,-1).trim();
      if(byId.has(id))expand(byId.get(id),next,depth+1);
    }
    for(const child of node.children)expand(child,next,depth+1);
  }
  expand(clean.documentElement,new Set(),0);
  const svg=clean.documentElement;
  const box=(svg.getAttribute('viewBox')??'').trim().split(/[ ,]+/).map(Number);
  const number=v=>{
    const m=/^([\d.]+)(px|cm|mm|in|pt|pc)?$/i.exec(v??'');
    return m?Number(m[1])*({px:1,cm:96/2.54,mm:96/25.4,in:96,pt:96/72,pc:16}[m[2]?.toLowerCase()??'px']??1):0;
  };
  const hasBox=box.length===4&&box.every(Number.isFinite)&&box[2]>0&&box[3]>0;
  let w=number(svg.getAttribute('width')),h=number(svg.getAttribute('height'));
  if(hasBox){
    if(!w&&!h){w=box[2];h=box[3];}
    else if(!w)w=h*box[2]/box[3];
    else if(!h)h=w*box[3]/box[2];
  }else if(!w||!h)throw Error('This SVG needs a viewBox or explicit width and height.');
  if(![w,h].every(Number.isFinite)||w<=0||h<=0)throw Error('The SVG has invalid dimensions.');
  if(!hasBox)svg.setAttribute('viewBox','0 0 '+w+' '+h);
  const scale=Math.min(1,2048/Math.max(w,h));
  svg.setAttribute('width',String(Math.max(1,w*scale)));
  svg.setAttribute('height',String(Math.max(1,h*scale)));
  return {xml:new XMLSerializer().serializeToString(svg),w,h};
}

function rasterHeader(bytes){
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const ascii=(at,n)=>String.fromCharCode(...bytes.subarray(at,at+n));
  const result=(mime,w,h)=>({mime,w,h});
  if(bytes.length<16)throw Error('This image file is incomplete.');
  if(ascii(0,8)==='\x89PNG\r\n\x1a\n'&&bytes.length>=24&&ascii(12,4)==='IHDR')
    return result('image/png',v.getUint32(16),v.getUint32(20));
  if(['GIF87a','GIF89a'].includes(ascii(0,6)))
    return result('image/gif',v.getUint16(6,true),v.getUint16(8,true));
  if(ascii(0,2)==='BM'&&bytes.length>=26){
    const header=v.getUint32(14,true);
    if(header===12)return result('image/bmp',v.getUint16(18,true),v.getUint16(20,true));
    if(header>=40)return result('image/bmp',v.getInt32(18,true),Math.abs(v.getInt32(22,true)));
  }
  if(ascii(0,4)==='RIFF'&&ascii(8,4)==='WEBP'){
    const kind=ascii(12,4);
    if(kind==='VP8X'&&bytes.length>=30)
      return result('image/webp',1+bytes[24]+(bytes[25]<<8)+(bytes[26]<<16),1+bytes[27]+(bytes[28]<<8)+(bytes[29]<<16));
    if(kind==='VP8L'&&bytes.length>=25&&bytes[20]===47){
      const n=v.getUint32(21,true);
      return result('image/webp',(n&16383)+1,((n>>>14)&16383)+1);
    }
    if(kind==='VP8 '&&bytes.length>=30&&bytes[23]===157&&bytes[24]===1&&bytes[25]===42)
      return result('image/webp',v.getUint16(26,true)&16383,v.getUint16(28,true)&16383);
  }
  if(bytes[0]===255&&bytes[1]===216){
    let at=2;
    while(at+4<bytes.length&&bytes[at]===255){
      while(bytes[at]===255)at++;
      const kind=bytes[at++];
      if(kind===217||kind===218||at+2>bytes.length)break;
      const len=v.getUint16(at);
      if(len<2||at+len>bytes.length)break;
      if((kind>=192&&kind<=207)&&![196,200,204].includes(kind)&&len>=7)
        return result('image/jpeg',v.getUint16(at+5),v.getUint16(at+3));
      at+=len;
    }
  }
  throw Error('Unsupported or damaged image. Choose a PNG, JPEG, WebP, GIF, BMP, or SVG.');
}

function dimensions(w,h){
  if(!Number.isInteger(w)||!Number.isInteger(h)||w<1||h<1||w>MAX_SIDE||h>MAX_SIDE||w*h>MAX_PIXELS)
    throw Error('Image is too large or damaged. Use at most 8,192 px per side and 24 megapixels.');
}
function dataURL(blob){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(Error('Could not read the artwork file.'));
    reader.readAsDataURL(blob);
  });
}
function decode(src){
  return new Promise((resolve,reject)=>{
    const image=new Image();
    image.onload=()=>resolve({w:image.naturalWidth,h:image.naturalHeight});
    image.onerror=()=>reject(Error('The browser could not decode this artwork. Try re-exporting it.'));
    image.src=src;
  });
}
export async function importArtwork(file){
  if(!file?.size)throw Error('This artwork file is empty.');
  if(file.size>MAX_ARTWORK_BYTES)throw Error('Artwork files must be under 12 MB.');
  const name=String(file.name??'Imported artwork').replace(/\.[a-z0-9]+$/i,'').slice(0,120);
  const bytes=new Uint8Array(await file.arrayBuffer());
  let w,h,src,type='image';
  if(file.type==='image/svg+xml'||/\.svg$/i.test(file.name??'')||/^\s*</u.test(new TextDecoder().decode(bytes.subarray(0,100)))){
    const safe=sanitizeSVG(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    ({w,h}=safe);
    src=await dataURL(new Blob([safe.xml],{type:'image/svg+xml'}));type='svg';
    await decode(src);
  }else{
    const header=rasterHeader(bytes);
    dimensions(header.w,header.h);
    src=await dataURL(new Blob([bytes],{type:header.mime}));
    ({w,h}=await decode(src));
    dimensions(w,h);
  }
  const scale=100/Math.max(w,h);
  return {type,name:name||'Imported artwork',src,w:w*scale,h:h*scale};
}

// Always run embedded project imagery through the same checks as a file
// import; never assign an untrusted source string straight to an image.
export async function validateArtworkSource(src,type){
  if(typeof src!=='string'||src.length>Math.ceil(MAX_ARTWORK_BYTES*4/3)+100)throw Error('Invalid embedded artwork.');
  const m=/^data:(image\/(?:png|jpeg|webp|gif|bmp|svg\+xml));base64,([A-Za-z0-9+/]+={0,2})$/i.exec(src);
  if(!m||((m[1].toLowerCase()==='image/svg+xml')!==(type==='svg')))throw Error('Projects can only contain embedded artwork.');
  const raw=atob(m[2]),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
  const result=await importArtwork(new Blob([bytes],{type:m[1].toLowerCase()}));
  if(result.type!==type)throw Error('Embedded artwork format does not match the project.');
  return result.src;
}

export function downloadFile(filename,value,mime='application/octet-stream'){
  const blob=value instanceof Blob?value:new Blob([value],{type:mime});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=filename;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30_000);
}
