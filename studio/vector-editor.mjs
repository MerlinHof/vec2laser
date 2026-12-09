import {sanitizeSVG} from './io.mjs';
import {parsePath,serializePath,pathHandles,individualSegments,roundPolyline} from './vector.mjs';

const NS='http://www.w3.org/2000/svg';
const ATTRS={
  path:[],rect:['x','y','width','height','rx','ry'],circle:['cx','cy','r'],
  ellipse:['cx','cy','rx','ry'],line:['x1','y1','x2','y2'],polygon:[],polyline:[],text:['x','y','font-size'],g:[]
};
const TYPES=new Set(Object.keys(ATTRS));
const NAMES={M:'Move / anchor',L:'Straight line',C:'Cubic Bézier',Q:'Quadratic Bézier',A:'Elliptical arc',Z:'Close path'};
const LABELS={M:['X','Y'],L:['X','Y'],C:['Handle 1 X','Handle 1 Y','Handle 2 X','Handle 2 Y','Anchor X','Anchor Y'],Q:['Handle X','Handle Y','Anchor X','Anchor Y'],A:['Radius X','Radius Y','Rotation °','Large arc','Sweep','Anchor X','Anchor Y']};
function make(name,values={}){
  const node=document.createElementNS(NS,name);
  for(const [k,v] of Object.entries(values))node.setAttribute(k,v);
  return node;
}
function asURI(xml){
  const bytes=new TextEncoder().encode(xml);
  let raw='';
  for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return 'data:image/svg+xml;base64,'+btoa(raw);
}
export function blankVectorSource(w,h){
  return asURI(`<svg xmlns="${NS}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"></svg>`);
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
export function createVectorEditor($,{apply}){
  const stage=$('vector-stage'),dialog=$('vector-dialog'),picker=$('vector-elements');
  const roundingBases=new WeakMap();
  const canRound=c=>c.length>0&&c.every(x=>['M','L','Z'].includes(x.type));
  let root,layerId,selected=null,segment=0,commands=[],drawPoints=null,drag=null,clone,overlay,pairs=[],sceneBox,dirty=false,creating=false;
  const notice=s=>$('vector-status').textContent=s;
  function activeMatrix(){
    const a=clone?.getScreenCTM(),entry=pairs.find(x=>x[0]===selected)?.[1]?.getScreenCTM(),b=stage.getScreenCTM();
    return a&&b ? b.inverse().multiply(entry??a):null;
  }
  function stagePoint(e){
    return new DOMPoint(e.clientX,e.clientY).matrixTransform(stage.getScreenCTM().inverse());
  }
  function point(e,local=false){
    const p=stagePoint(e);
    const matrix=local?activeMatrix():null;
    return matrix?p.matrixTransform(matrix.inverse()):p;
  }
  function resize(){
    const [x,y,w,h]=sceneBox;
    const margin=.07*Math.max(w,h);
    stage.setAttribute('viewBox',`${x-margin} ${y-margin} ${w+margin*2} ${h+margin*2}`);
  }
  function renderArtwork(){
    const [x,y,w,h]=sceneBox;
    clone=document.importNode(root,true);
    const originals=[root,...root.querySelectorAll('*')], copied=[clone,...clone.querySelectorAll('*')];
    pairs=originals.map((o,i)=>[o,copied[i]]).filter(([o])=>TYPES.has(o.localName)&&!o.closest('defs,clipPath,mask,marker,symbol,pattern'));
    namespaceVectorIds(clone);
    for(const [k,v] of Object.entries({x,y,width:w,height:h}))clone.setAttribute(k,v);
    clone.setAttribute('preserveAspectRatio','none');
    for(const [i,[,n]] of pairs.entries())n.dataset.vectorIndex=i;
    overlay=make('g');
    stage.replaceChildren(make('rect',{x,y,width:w,height:h,fill:'#fffdf6',stroke:'#c4cdbf','stroke-width':Math.max(w,h)/900}),clone,overlay);
  }
  function handles(){
    overlay.replaceChildren();
    const matrix=activeMatrix(),ctm=stage.getScreenCTM(),r=ctm?5/Math.max(.00001,Math.hypot(ctm.a,ctm.b)):1;
    if(drawPoints){
      if(drawPoints.length){
        overlay.append(make('polyline',{points:drawPoints.map(p=>p.x+','+p.y).join(' '),fill:'none',class:'vector-control-line'}));
        for(const p of drawPoints)overlay.append(make('circle',{cx:p.x,cy:p.y,r,class:'vector-handle'}));
      }
      return;
    }
    if(!matrix)return;
    const points=pathHandles(commands).slice(0,1500).map(h=>({...h,p:new DOMPoint(h.x,h.y).matrixTransform(matrix)}));
    const anchors=new Map(points.filter(p=>p.kind==='anchor').map(p=>[p.index,p.p]));
    for(const h of points.filter(p=>p.kind==='control')){
      const end=anchors.get(h.index);
      const start=h.point===0?[...anchors].findLast(([i])=>i<h.index)?.[1]??end:end;
      if(start)overlay.append(make('line',{x1:start.x,y1:start.y,x2:h.p.x,y2:h.p.y,class:'vector-control-line'}));
    }
    for(const h of points){
      const size=h.kind==='anchor'?r:r*.81;
      overlay.append(make('circle',{
        cx:h.p.x,cy:h.p.y,r:size,'data-index':h.index,'data-point':h.point,'data-kind':h.kind,
        class:'vector-handle'+(h.index===segment?' selected':'')
      }));
    }
  }
  function option(label,value){return new Option(label,String(value));}
  function field(label,value,onChange,options={}){
    const wrap=document.createElement('label'),input=document.createElement('input');
    wrap.append(document.createTextNode(label),input);
    input.type=options.boolean?'checkbox':options.text?'text':'number';
    if(options.boolean)input.checked=!!value;
    else input.value=value;
    if(!options.text&&!options.boolean){input.step='any';if(options.min!==undefined)input.min=options.min;}
    input.addEventListener('change',()=>{
      if(!input.checkValidity()||(!options.text&&!options.boolean&&!Number.isFinite(input.valueAsNumber))){input.value=value;return;}
      try{onChange(options.boolean?Number(input.checked):options.text?input.value:input.valueAsNumber);}
      catch(error){notice(error.message);input.value=value;}
    });
    return wrap;
  }
  function writePath(){
    const path=serializePath(commands);selected.setAttribute('d',path);
    pairs.find(([o])=>o===selected)?.[1]?.setAttribute('d',path);
    dirty=true;
  }
  function coordsPanel(){
    const command=commands[segment],box=$('vector-coordinates');
    box.replaceChildren();
    $('vector-kind-row').hidden=!command||['M','Z'].includes(command.type);
    if(!command)return;
    $('vector-kind').value=command.type;
    for(const [i,label] of (LABELS[command.type]??[]).entries()){
      const boolean=command.type==='A'&&(i===3||i===4);
      box.append(field(label,command.values[i],v=>{
        const old=command.values[i];command.values[i]=v;
        try{writePath();handles();}catch(e){command.values[i]=old;throw e;}
      },{boolean,min:command.type==='A'&&i<2?0:undefined}));
    }
  }
  function panel(){
    const items=pairs.map(([o],i)=>option((o.id?o.id+' · ':'')+o.localName+' '+(i+1),i));
    picker.replaceChildren(option('Choose an element',''),...items);
    picker.value=String(pairs.findIndex(([o])=>o===selected));if(picker.selectedIndex<0)picker.value='';
    $('vector-properties').hidden=!selected;$('vector-path-fields').hidden=!commands.length;
    $('vector-round').hidden=!selected||!canRound(commands)&&!roundingBases.has(selected)&&!['polygon','polyline','rect'].includes(selected.localName);
    $('vector-close-path').disabled=!drawPoints||drawPoints.length<3;
    $('vector-finish-path').disabled=!drawPoints||drawPoints.length<2;
    $('vector-draw').setAttribute('aria-pressed',String(!!drawPoints));
    if(!selected)return;
    const convert=$('vector-to-path');
    convert.hidden=!['line','polygon','polyline','rect','circle','ellipse'].includes(selected.localName);
    const attrs=$('vector-attributes');
    attrs.replaceChildren();
    const node=selected;
    for(const key of [...ATTRS[node.localName], 'fill','stroke','stroke-width']){
      const isText=key==='fill'||key==='stroke';
      const original=node.getAttribute(key);
      attrs.append(field(key,original??(isText?'':key==='font-size'?16:key==='stroke-width'?1:0),v=>{
        if(isText&&!/^(?:[a-z]+|#[0-9a-f]{3,8}|)$/i.test(v))throw Error('Use a hex color, a color name, or none.');
        if(v==='')node.removeAttribute(key);else node.setAttribute(key,v);
        dirty=true;renderArtwork();handles();
      },{text:isText,min:['r','rx','ry','width','height','stroke-width','font-size'].includes(key)?0:undefined}));
    }
    if(node.localName==='text'&&!node.querySelector('tspan'))attrs.append(field('Text',node.textContent,v=>{
      node.textContent=v.slice(0,1200);dirty=true;renderArtwork();handles();
    },{text:true}));
    $('vector-segment').replaceChildren(...commands.map((c,i)=>option((i+1)+' · '+NAMES[c.type],i)));
    $('vector-segment').value=segment;coordsPanel();
  }
  function select(node){
    selected=node;segment=0;commands=[];
    try{if(node?.localName==='path')commands=parsePath(node.getAttribute('d')??'');}
    catch(error){notice(error.message);}
    panel();handles();
  }
  function freshPath(){
    if(!drawPoints)drawPoints=[];
    select(null);notice('Tap to add points, then finish the path.');handles();
  }
  function finish(close){
    if(!drawPoints||drawPoints.length<(close?3:2))return;
    const path=make('path',{d:serializePath([...drawPoints.map((p,i)=>({type:i?'L':'M',values:[p.x,p.y]})),...close?[{type:'Z',values:[]}]:[]]),fill:close?'#c88048':'none',stroke:'#263b31','stroke-width':Math.min(...sceneBox.slice(2))/140});
    root.append(root.ownerDocument.importNode(path,true));dirty=true;drawPoints=null;renderArtwork();select(root.lastElementChild);
    notice('Path added. Select a segment or drag its anchor.');
  }
  function convert(){
    const n=selected;
    const g=(k,d=0)=>{const a=n.getAttribute(k);if(a===null)return d;const val=Number(a);if(!Number.isFinite(val))throw Error('Convert absolute SVG lengths to plain numbers first.');return val;};
    let d;
    if(n.localName==='line')d=`M ${g('x1')} ${g('y1')} L ${g('x2')} ${g('y2')}`;
    else if(['polygon','polyline'].includes(n.localName)){
      const nums=(n.getAttribute('points')??'').match(/[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/gi)??[];
      if(nums.length<4||nums.length%2)throw Error('This shape has an invalid point list.');
      d='M '+nums.join(' ')+(n.localName==='polygon'?' Z':'');
    }else if(n.localName==='rect'){
      const x=g('x'),y=g('y'),w=g('width'),h=g('height'),rx=Math.min(w/2,g('rx',g('ry'))),ry=Math.min(h/2,g('ry',g('rx')));
      if(rx>0&&ry>0)d=`M ${x+rx} ${y} H ${x+w-rx} A ${rx} ${ry} 0 0 1 ${x+w} ${y+ry} V ${y+h-ry} A ${rx} ${ry} 0 0 1 ${x+w-rx} ${y+h} H ${x+rx} A ${rx} ${ry} 0 0 1 ${x} ${y+h-ry} V ${y+ry} A ${rx} ${ry} 0 0 1 ${x+rx} ${y} Z`;
      else d=`M ${x} ${y} H ${x+w} V ${y+h} H ${x} Z`;
    }else{
      const x=g('cx'),y=g('cy'),rx=g('rx',g('r')),ry=g('ry',g('r'));
      if(rx<=0||ry<=0)throw Error('This element needs a nonzero radius.');
      d=`M ${x-rx} ${y} A ${rx} ${ry} 0 0 1 ${x+rx} ${y} A ${rx} ${ry} 0 0 1 ${x-rx} ${y} Z`;
    }
    const p=root.ownerDocument.createElementNS(NS,'path');
    for(const a of n.attributes)if(![...ATTRS[n.localName],'points'].includes(a.localName))p.setAttribute(a.name,a.value);
    p.setAttribute('d',serializePath(parsePath(d)));n.replaceWith(p);dirty=true;renderArtwork();select(p);
    notice('Converted to an editable path.');
  }
  picker.addEventListener('change',()=>{drawPoints=null;select(picker.value===''?null:pairs[Number(picker.value)]?.[0]);});
  $('vector-segment').addEventListener('change',e=>{segment=+e.target.value;coordsPanel();handles();});
  $('vector-kind').addEventListener('change',e=>{
    const current=commands[segment],type=e.target.value;
    if(!current||type===current.type||['M','Z'].includes(current.type))return;
    const end=current.values.slice(-2);
    let start=[0,0],sub=start;
    for(const cmd of commands.slice(0,segment)){
      if(cmd.type==='Z')start=sub;
      else {start=cmd.values.slice(-2);if(cmd.type==='M')sub=start;}
    }
    const at=t=>start.map((x,i)=>x+(end[i]-x)*t);
    const reach=Math.max(.5,Math.hypot(end[0]-start[0],end[1]-start[1])*.62);
    const values=type==='A'?[reach,reach,0,0,1,...end]:type==='C'?[...at(1/3),...at(2/3),...end]:type==='Q'?[...at(.5),...end]:end;
    commands[segment]={type,values};
    try{writePath();panel();handles();}catch(error){commands[segment]=current;notice(error.message);coordsPanel();}
  });
  $('vector-draw').addEventListener('click',()=>{if(drawPoints){drawPoints=null;panel();handles();}else freshPath();});
  $('vector-close-path').addEventListener('click',()=>finish(true));
  $('vector-finish-path').addEventListener('click',()=>finish(false));
  $('vector-delete').addEventListener('click',()=>{
    if(!selected)return;
    const parent=selected.parentElement;selected.remove();dirty=true;renderArtwork();select(parent!==root?parent:null);
    notice('Element removed from this edit. Discard changes to restore it.');
  });
  $('vector-round-apply').addEventListener('click',()=>{
    try{
      const radius=$('vector-radius'),smooth=$('vector-smoothing');
      if(!radius.reportValidity()||!smooth.reportValidity())return;
      if(!commands.length&&['polygon','polyline','rect'].includes(selected?.localName))convert();
      const saved=roundingBases.get(selected),current=serializePath(commands);
      const base=saved?.output===current?saved.base:commands;
      const next=roundPolyline(base,radius.valueAsNumber,smooth.valueAsNumber/100);
      const output=serializePath(next);
      commands=next;segment=0;writePath();roundingBases.set(selected,{base,output});
      panel();handles();notice('Corners rounded. Change the radius or smoothing to refine them.');
    }catch(error){notice(error.message);}
  });
  $('vector-to-path').addEventListener('click',()=>{try{convert();}catch(e){notice(e.message);}});
  stage.addEventListener('pointerdown',e=>{
    if(e.button!==0||drag)return;
    if(drawPoints){
      if(drawPoints.length>=1500){notice('Finish this path before adding more points.');return;}
      const p=point(e),[x,y,w,h]=sceneBox;
      if(p.x<x||p.y<y||p.x>x+w||p.y>y+h)return;
      drawPoints.push(p);panel();handles();return;
    }
    const h=e.target.dataset;
    if('point' in h){segment=+h.index;drag={id:e.pointerId,index:segment,point:+h.point,original:[...commands[segment].values],dirty};stage.setPointerCapture(e.pointerId);$('vector-segment').value=segment;coordsPanel();handles();return;}
    const idx=e.target.closest('[data-vector-index]')?.dataset.vectorIndex;
    if(idx!==undefined)select(pairs[+idx][0]);
  });
  stage.addEventListener('pointermove',e=>{
    if(drag?.id!==e.pointerId)return;
    try{
      const p=point(e,true),v=commands[drag.index].values,old=[v[drag.point],v[drag.point+1]];
      v[drag.point]=Math.round(p.x*1000)/1000;v[drag.point+1]=Math.round(p.y*1000)/1000;
      try{writePath();}catch(error){[v[drag.point],v[drag.point+1]]=old;throw error;}
      handles();
    }catch(error){notice(error.message);}
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(event,e=>{
    if(drag?.id!==e.pointerId)return;
    const old=drag;drag=null;
    if(event==='pointercancel'){
      commands[old.index].values=old.original;writePath();dirty=old.dirty;handles();
    }
    coordsPanel();
  });
  for(const key of ['vector-cancel','vector-discard'])$(key).addEventListener('click',()=>dialog.close());
  $('vector-save').addEventListener('click',()=>{
    try{
      if(drag){notice('Finish dragging before applying.');return;}
      if(drawPoints?.length){notice('Finish or cancel the open path before applying.');return;}
      if(creating&&!root.children.length){notice('Draw a path before applying.');return;}
      if(dirty||creating)apply(layerId,asURI(sanitizeSVG(new XMLSerializer().serializeToString(root)).xml));
      dialog.close();
    }catch(e){notice(e.message);}
  });
  dialog.addEventListener('close',()=>{root=clone=overlay=selected=null;drag=drawPoints=null;commands=[];pairs=[];stage.replaceChildren();});
  const observer=new ResizeObserver(()=>{if(dialog.open&&overlay)handles();});
  observer.observe(stage);
  return {open(layer){
    try{
      creating=!layer;layerId=layer?.id;
      root=readSVG(layer?.src??blankVectorSource(100,65));
      sceneBox=root.getAttribute('viewBox').trim().split(/[ ,]+/).map(Number);
      if(sceneBox.length!==4||!sceneBox.every(Number.isFinite)||sceneBox.slice(2).some(x=>x<=0))throw Error('Invalid vector view box.');
      drawPoints=null;drag=null;dirty=false;
      dialog.showModal();resize();renderArtwork();
      select(pairs.find(([n])=>n.localName==='path')?.[0]??pairs[0]?.[0]??null);
      if(creating)freshPath();else notice('Select an element or drag path handles. Changes stay here until you apply.');
    }catch(error){if(dialog.open)dialog.close();throw error;}
  }};
}
