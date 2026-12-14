const VERSION=1;
const HISTORY_LIMIT=80;
const HISTORY_ART_LIMIT=80*1024*1024;
const MAX_NODES=2000;
const MAX_DEPTH=24;
const MAX_SOURCE=16*1024*1024+100; // base64 for a 12 MiB import
const MAX_PROJECT_ART=48*1024*1024;
const MIN_SIZE=.000001;
const MAX_SIZE=1e7;
const TYPES=new Set(['rect','rectangle','ellipse','circle','line','polygon','polyline','path','shape','text','svg','image','group']);
const MODES=new Set(['cut','score','engrave','mark','ignore','guide','none']);
// Documents are JSON-shaped. Copy object/array structure while reusing
// immutable string payloads, especially large imported image data URLs.
const clone=value=>Array.isArray(value)?value.map(clone):value&&typeof value==='object'
  ?Object.fromEntries(Object.entries(value).map(([key,item])=>[key,clone(item)])):value;
function equal(a,b){
  if(a===b)return true;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const keys=Object.keys(a);
  return keys.length===Object.keys(b).length&&keys.every(key=>Object.hasOwn(b,key)&&equal(a[key],b[key]));
}
function artworkStrings(doc){
  const payloads=new Set();
  const visit=items=>{for(const node of items){
    if(node.src)payloads.add(node.src);
    if(node.vectorBase)payloads.add(node.vectorBase);
    if(node.d)payloads.add(node.d);
    if(node.points)payloads.add(node.points);
    if(node.children)visit(node.children);
  }};
  visit(doc.items);
  return payloads;
}
const own=(o,k)=>Object.hasOwn(o,k);
let serial=0;
export function uid(){
  return globalThis.crypto?.randomUUID?.()??'node-'+Date.now().toString(36)+'-'+(++serial).toString(36);
}

export function blank(name='Untitled project',width=300,height=200){
  return normalizeProject({name,width,height,items:[]});
}

function object(value,label){
  if(!value||typeof value!=='object'||Array.isArray(value))throw new TypeError(label+' must be an object');
  return value;
}
function number(value,fallback,label,min=-MAX_SIZE,max=MAX_SIZE){
  if(value===undefined&&fallback!==undefined)return fallback;
  if(typeof value!=='number'||!Number.isFinite(value)||value<min||value>max)throw new TypeError('Invalid '+label);
  return value;
}
function string(value,fallback,label,limit=200){
  if(value===undefined&&fallback!==undefined)return fallback;
  if(typeof value!=='string'||value.length>limit)throw new TypeError('Invalid '+label);
  return value;
}
function color(value,fallback){
  if(value===undefined)return fallback;
  if(typeof value!=='string'||value.length>48||!(/^(?:none|transparent|#[\da-f]{3,8}|[a-z]+|(?:rgb|rgba|hsl|hsla)\([\d.,%+\-\s/]+\))$/i.test(value)))throw new TypeError('Invalid paint color');
  return value;
}
function tags(value,fallback){
  const name=string(value,fallback,'name');
  return name.trim()||fallback;
}
function wrap(angle){return ((angle+180)%360+360)%360-180;}

export const DEFAULT_OPERATION_ORDER=Object.freeze(['engrave','mark','score','cut']);

export function normalizeProject(value){
  if(typeof value==='string')value=JSON.parse(value);
  let doc=object(value,'Project');
  if(own(doc,'doc')){
    if(doc.version!==undefined&&doc.version!==VERSION)throw new TypeError('Unsupported project version');
    doc=object(doc.doc,'Project document');
  }
  if(doc.version!==undefined&&doc.version!==VERSION)throw new TypeError('Unsupported project version');
  if(!Array.isArray(doc.items))throw new TypeError('Project items must be an array');
  let count=0,sourceSize=0;
  const ids=new Set();
  function normalizeNode(source,depth){
    if(++count>MAX_NODES||depth>MAX_DEPTH)throw new TypeError('Project is too complex');
    const raw=object(source,'Object');
    const type=raw.type;
    if(!TYPES.has(type))throw new TypeError('Unknown object type: '+String(type));
    const id=raw.id===undefined?uid():string(raw.id,undefined,'object ID',100);
    if(!id||ids.has(id))throw new TypeError('Duplicate or empty object ID');
    ids.add(id);
    const mode=raw.mode??(['text','image','svg'].includes(type)?'engrave':'score');
    if(!MODES.has(mode))throw new TypeError('Invalid object mode');
    const sizeMin=type==='line'?0:MIN_SIZE;
    const node={id,name:tags(raw.name,type[0].toUpperCase()+type.slice(1)),type,
      x:number(raw.x,0,'object x'),y:number(raw.y,0,'object y'),
      w:number(raw.w,10,'object width',sizeMin),h:number(raw.h,10,'object height',sizeMin),
      angle:wrap(number(raw.angle,0,'rotation')),fill:color(raw.fill,'none'),stroke:color(raw.stroke,'#101820'),mode};
    if(raw.appearance!==undefined){
      if(!['fill','outline','both'].includes(raw.appearance))throw new TypeError('Invalid object appearance');
      node.appearance=raw.appearance;
    }
    const shear=number(raw.shear,0,'shear');
    if(shear)node.shear=shear;
    if(type==='group'){
      if(!Array.isArray(raw.children)||!raw.children.length)throw new TypeError('Group must contain at least one object');
      node.baseW=number(raw.baseW,node.w,'group base width',MIN_SIZE);
      node.baseH=number(raw.baseH,node.h,'group base height',MIN_SIZE);
      node.children=raw.children.map(child=>normalizeNode(child,depth+1));
      if(raw.clipSource!==undefined){
        if(!node.children.some(child=>child.id===raw.clipSource&&['rect','rectangle','ellipse','circle'].includes(child.type)))
          throw new TypeError('Invalid design mask shape');
        node.clipSource=raw.clipSource;
      }
    }
    for(const key of ['src','d','points']){
      if(raw[key]===undefined)continue;
      node[key]=string(raw[key],undefined,key,MAX_SOURCE);
      sourceSize+=node[key].length;
      if(sourceSize>MAX_PROJECT_ART)throw new TypeError('Project artwork is too large');
    }
    if(type==='svg'||type==='image'||node.src!==undefined){
      // This is a structural check only. IO re-validates/sanitizes the
      // embedded bytes as artwork before a loaded project is rendered.
      const prefix=/^data:(image\/(?:png|jpeg|webp|gif|bmp|svg\+xml));base64,/i.exec(node.src??'');
      if(!prefix||((prefix[1].toLowerCase()==='image/svg+xml')!==(type==='svg'))||type!=='image'&&type!=='svg')
        throw new TypeError('Invalid embedded artwork');
    }
    if(raw.vectorBase!==undefined){
      if(type!=='svg'||typeof raw.vectorBase!=='string'||!/^data:image\/svg\+xml;base64,[a-z0-9+/=]+$/i.test(raw.vectorBase))
        throw new TypeError('Invalid source for editable vector corners');
      node.vectorBase=string(raw.vectorBase,undefined,'vector source',MAX_SOURCE);
      sourceSize+=node.vectorBase.length;
      if(sourceSize>MAX_PROJECT_ART)throw new TypeError('Project artwork is too large');
    }
    if(type==='text'||raw.text!==undefined)node.text=string(raw.text,'Text','text',10000);
    if(type==='text'&&raw.textFit!==undefined){
      if(typeof raw.textFit!=='boolean')throw new TypeError('Invalid text fit');
      node.textFit=raw.textFit;
    }
    if(type==='text'&&raw.textOperations!==undefined){
      const mods=Object.entries(object(raw.textOperations,'Text operations'));
      if(mods.length>12000)throw new TypeError('Too many text operations');
      node.textOperations={};
      for(const [key,mode] of mods){
        if(!/^\d{1,3}\.\d{1,3}(?:\.\d{1,4})?$/.test(key)||!['engrave','mark','cut','score','ignore'].includes(mode))throw new TypeError('Invalid text operation');
        node.textOperations[key]=mode;
      }
    }
    if(type==='text'||raw.font!==undefined)node.font=string(raw.font,'sans-serif','font',200);
    for(const key of ['fontSize','strokeWidth','rx','ry','opacity']){
      if(raw[key]!==undefined)node[key]=number(raw[key],undefined,key,0,key==='opacity'?1:MAX_SIZE);
    }
    if(raw.cornerRadii!==undefined){
      if(type!=='svg')throw new TypeError('Individual corner radii require editable SVG artwork');
      const entries=Object.entries(object(raw.cornerRadii,'individual corner radii'));
      if(entries.length>12000)throw new TypeError('Too many individual corner radii');
      node.cornerRadii=Object.fromEntries(entries.map(([key,value])=>{
        if(!/^\d{1,5}\.\d{1,5}$/.test(key))throw new TypeError('Invalid corner reference');
        return [key,number(value,undefined,'individual corner radius',0,1000)];
      }));
    }
    if(raw.cornerSmoothing!==undefined)node.cornerSmoothing=number(raw.cornerSmoothing,undefined,'cornerSmoothing',0,1);
    if(raw.raster!==undefined){
      if(type!=='image')throw new TypeError('Image adjustments require a raster layer');
      const raster=object(raw.raster,'Image adjustments');
      if(raster.invert!==undefined&&typeof raster.invert!=='boolean')throw new TypeError('Invalid image inversion');
      node.raster={brightness:number(raster.brightness,0,'brightness',-100,100),
        contrast:number(raster.contrast,0,'contrast',-100,100),
        threshold:number(raster.threshold,0,'threshold',0,255),invert:raster.invert??false};
    }
    if(raw.locked!==undefined){if(typeof raw.locked!=='boolean')throw new TypeError('Invalid lock');node.locked=raw.locked;}
    if(raw.hidden!==undefined){if(typeof raw.hidden!=='boolean')throw new TypeError('Invalid visibility');node.hidden=raw.hidden;}
    return node;
  }
  const operations={};
  if(doc.operations!==undefined){
    const saved=object(doc.operations,'Operation profiles');
    for(const mode of ['engrave','mark','score','cut'])if(saved[mode]!==undefined){
      const profile=object(saved[mode],'Operation profile'), result={};
      for(const [key,min,max] of [['feed',1,10000],['power',1,10000],['spacing',.05,5],['passes',1,8]]){
        if(profile[key]===undefined)continue;
        result[key]=number(profile[key],undefined,key,min,max);
        if(key==='passes'&&!Number.isInteger(result[key]))throw new TypeError('Passes must be a whole number');
      }
      operations[mode]=result;
    }
  }
  const layerOrder={};
  for(const band of ['engraving','cut'])if(Array.isArray(doc.layerOrder?.[band]))
    layerOrder[band]=[...new Set(doc.layerOrder[band].filter(id=>typeof id==='string'&&id.length>0&&id.length<=100))].slice(0,1200);
  return {name:tags(doc.name,'Untitled project'),
    width:number(doc.width,300,'work area width',MIN_SIZE),
    height:number(doc.height,200,'work area height',MIN_SIZE),
    items:doc.items.map(node=>normalizeNode(node,0)),...(doc.operations!==undefined?{operations}:{}),...(Object.keys(layerOrder).length?{layerOrder}:{})};
}

export function makeStore(initialDoc=blank()){
  let current=normalizeProject(initialDoc),gesture=null;
  const past=[],future=[];
  const artwork=new WeakMap();
  function payloads(doc){
    if(!artwork.has(doc))artwork.set(doc,artworkStrings(doc));
    return artwork.get(doc);
  }
  function limitHistory(after){
    const unique=new Set(payloads(after));
    let bytes=[...unique].reduce((sum,value)=>sum+value.length,0);
    for(let i=past.length-1;i>=0;i--){
      for(const value of payloads(past[i]))if(!unique.has(value)){unique.add(value);bytes+=value.length;}
      if(bytes>HISTORY_ART_LIMIT){past.splice(0,i+1);break;}
    }
  }
  function remember(before,after){
    if(equal(before,after))return false;
    past.push(before);
    if(past.length>HISTORY_LIMIT)past.shift();
    limitHistory(after);
    future.length=0;
    return true;
  }
  return {
    get doc(){return current;},
    get canUndo(){return past.length>0;},
    get canRedo(){return future.length>0;},
    get gesturing(){return gesture!==null;},
    commit(mutator){
      if(gesture!==null)throw new Error('Finish or cancel the live gesture before committing');
      const draft=clone(current);
      const result=mutator(draft);
      if(remember(current,draft))current=draft;
      return result;
    },
    begin(){
      if(gesture===null){gesture=current;current=clone(current);}
      return current;
    },
    finish(){
      if(gesture===null)return false;
      const before=gesture;gesture=null;
      if(remember(before,current))return true;
      current=before;return false;
    },
    cancel(){
      if(gesture===null)return false;
      current=gesture;gesture=null;return true;
    },
    undo(){
      this.cancel();
      if(!past.length)return false;
      future.push(current);current=past.pop();return true;
    },
    redo(){
      this.cancel();
      if(!future.length)return false;
      past.push(current);current=future.pop();return true;
    },
    replace(value){
      const replacement=normalizeProject(value);
      current=replacement;past.length=0;future.length=0;gesture=null;
      return current;
    }
  };
}

// SVG-style [a,b,c,d,e,f] affine matrices, using column vectors.
const IDENTITY=[1,0,0,1,0,0];
export function multiply(a,b){
  return [
    a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],
    a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],
    a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]
  ];
}
export function nodeMatrix(node,scaleGroup=true){
  const radians=(node.angle??0)*Math.PI/180;
  const c=Math.cos(radians),s=Math.sin(radians),shear=node.shear??0;
  const scaled=scaleGroup&&node.type==='group';
  const sx=scaled?node.w/(node.baseW??node.w):1,sy=scaled?node.h/(node.baseH??node.h):1;
  return [c*sx,s*sx,(c*shear-s)*sy,(s*shear+c)*sy,node.x,node.y];
}
const apply=(m,x,y)=>[m[0]*x+m[2]*y+m[4],m[1]*x+m[3]*y+m[5]];
const box=(left,top,right,bottom)=>({left,top,right,bottom,x:(left+right)/2,y:(top+bottom)/2,w:right-left,h:bottom-top});
function merge(boxes){
  if(!boxes.length)return null;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(const b of boxes){
    left=Math.min(left,b.left);top=Math.min(top,b.top);right=Math.max(right,b.right);bottom=Math.max(bottom,b.bottom);
  }
  return box(left,top,right,bottom);
}
function worldBounds(node,world){
  const m=multiply(world,nodeMatrix(node));
  if(node.type==='group'&&node.children?.length)return merge(node.children.map(child=>worldBounds(child,m)));
  // Bound the editable frame rather than the artwork's painted stroke.
  const extentX=(Math.abs(m[0])*node.w+Math.abs(m[2])*node.h)/2;
  const extentY=(Math.abs(m[1])*node.w+Math.abs(m[3])*node.h)/2;
  return box(m[4]-extentX,m[5]-extentY,m[4]+extentX,m[5]+extentY);
}
export const bounds=node=>worldBounds(node,IDENTITY);
const idSet=ids=>new Set(typeof ids==='string'?[ids]:ids);
export function selectionBounds(doc,ids){
  const set=idSet(ids);
  return merge(doc.items.filter(node=>set.has(node.id)).map(bounds));
}
// Inspector positions use the visible frame's top-left in artboard mm,
// even while editing children in a transformed group.
export function artboardSelectionBounds(items,ids,matrix=IDENTITY){
  const set=idSet(ids);
  return merge(items.filter(node=>set.has(node.id)).map(node=>worldBounds(node,matrix)));
}
export function moveSelectionToArtboard(items,ids,matrix,axis,value){
  const b=artboardSelectionBounds(items,ids,matrix);
  if(!b)return;
  const [a,c,d,e]=matrix,det=a*e-c*d;
  if(!Number.isFinite(det)||Math.abs(det)<1e-14)throw Error('This group is too small to position accurately.');
  const dx=axis==='x'?value-b.left:0,dy=axis==='y'?value-b.top:0;
  const set=idSet(ids);
  for(const node of items)if(set.has(node.id)){
    node.x+=(e*dx-d*dy)/det;
    node.y+=(a*dy-c*dx)/det;
  }
}
const move=(node,x,y)=>({...node,x:node.x+x,y:node.y+y});
export function group(doc,ids){
  const set=idSet(ids);
  const selected=doc.items.filter(node=>set.has(node.id));
  if(selected.length<2)return selected.map(node=>node.id);
  const b=merge(selected.map(bounds));
  const w=Math.max(MIN_SIZE,b.w),h=Math.max(MIN_SIZE,b.h);
  const result={id:uid(),name:'Group',type:'group',x:b.x,y:b.y,w,h,
    baseW:w,baseH:h,angle:0,fill:'none',stroke:'none',mode:'none',
    children:selected.map(node=>move(node,-b.x,-b.y))};
  const front=selected.at(-1);
  doc.items=doc.items.flatMap(node=>node===front?[result]:set.has(node.id)?[]:[node]);
  return [result.id];
}
function bake(parent,child){
  const m=multiply(parent,nodeMatrix(child,false));
  const sx=Math.hypot(m[0],m[1]);
  const c=m[0]/sx,s=m[1]/sx;
  const sy=c*m[3]-s*m[2];
  const shear=(c*m[2]+s*m[3])/sy;
  const result={...child,x:m[4],y:m[5],w:child.w*sx,h:child.h*sy,angle:wrap(Math.atan2(s,c)*180/Math.PI)};
  if(Math.abs(shear)>1e-12)result.shear=shear;else delete result.shear;
  if(child.type==='group'){result.baseW=child.baseW??child.w;result.baseH=child.baseH??child.h;}
  return result;
}
export function ungroup(doc,ids){
  const set=idSet(ids),selected=[];
  doc.items=doc.items.flatMap(node=>{
    if(!set.has(node.id))return[node];
    const children=node.type==='group'&&node.children?.length?node.children.map(child=>bake(nodeMatrix(node),child)):[node];
    selected.push(...children.map(child=>child.id));
    return children;
  });
  return selected;
}
function freshLayer(node){
  const copy=clone(node);
  function renew(layer){
    layer.id=uid();
    if(layer.children){
      const shape=layer.children.find(child=>child.id===layer.clipSource);
      layer.children.forEach(renew);
      if(shape)layer.clipSource=shape.id;
    }
  }
  renew(copy);
  return copy;
}

// A document clipboard is intentionally local to the current app instance.
export function copyLayers(items,ids){
  const selected=idSet(ids);
  return items.filter(node=>selected.has(node.id)).map(clone);
}

export function pasteLayers(items,copies,dx=0,dy=0){
  const nodes=copies.map(freshLayer);
  for(const node of nodes){node.x+=dx;node.y+=dy;}
  items.push(...nodes);
  return nodes.map(node=>node.id);
}

export function duplicate(doc,ids,dx=5,dy=5){
  const set=idSet(ids),duplicated=[];
  doc.items=doc.items.flatMap(node=>{
    if(!set.has(node.id))return[node];
    const copy=freshLayer(node);copy.x+=dx;copy.y+=dy;
    duplicated.push(copy.id);
    return[node,copy];
  });
  return duplicated;
}
export function moveLayer(doc,ids,direction){
  const set=idSet(ids),items=doc.items;
  if(direction==='front'||direction==='top'||direction==='back'||direction==='bottom'){
    const selected=items.filter(node=>set.has(node.id)),other=items.filter(node=>!set.has(node.id));
    const next=direction==='front'||direction==='top'?[...other,...selected]:[...selected,...other];
    if(next.every((node,i)=>node===items[i]))return false;
    doc.items=next;return true;
  }
  if(!['up','down','forward','backward',1,-1].includes(direction))throw new TypeError('Unknown layer direction');
  const step=direction==='up'||direction==='forward'||direction===1?1:-1;
  let changed=false;
  for(let i=step===1?items.length-2:1;i>=0&&i<items.length;i-=step){
    if(set.has(items[i].id)&&!set.has(items[i+step].id)){
      [items[i],items[i+step]]=[items[i+step],items[i]];changed=true;
    }
  }
  return changed;
}
export function align(doc,ids,kind){
  const key={left:'left',right:'right',top:'top',bottom:'bottom',center:'x',middle:'y',x:'x',y:'y','center-x':'x','center-y':'y',horizontal:'x',vertical:'y'}[kind];
  if(!key)throw new TypeError('Unknown alignment');
  const set=idSet(ids),nodes=doc.items.filter(node=>set.has(node.id));
  if(nodes.length<2)return false;
  const boxes=nodes.map(bounds),target=merge(boxes)[key];
  const axis=['left','right','x'].includes(key)?'x':'y';
  let changed=false;
  for(const [i,node] of nodes.entries()){
    const delta=target-boxes[i][key];
    if(Math.abs(delta)>1e-10){node[axis]+=delta;changed=true;}
  }
  return changed;
}
