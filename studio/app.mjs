import {maskCandidate,makeDesignMask,releaseDesignMask,renderDesignClip,maskContent} from './design-masks.mjs';
import {canvasViewBox,makeRulers} from './rulers.mjs';
import {DEMO} from './demo-config.mjs';
import {uid,blank,makeStore,normalizeProject,group,ungroup,duplicate,copyLayers,pasteLayers,align,multiply,nodeMatrix,selectionBounds,bounds,artboardSelectionBounds,moveSelectionToArtboard} from './model.mjs';
import {roundedRectPath} from './vector.mjs';
import {loadImageAlphaContours,readCanvasAlpha,traceSilhouette} from './raster-outline.mjs';
import {textOutline,textGlyphs,glyphStrokes,glyphJob,naturalTextWidth} from './text-outline.mjs';
import {inlineVectorSource,splitVectorSource,splitPathSegments,roundVectorSource} from './vector-editor.mjs';
import {createCanvasVectors} from './design-vectors.mjs';
import {planJob} from './job.mjs';
import {createMachine} from './machine.mjs';
import {importArtwork,downloadFile,validateArtworkSource} from './io.mjs';

const $=id=>document.getElementById(id);
const svgNS='http://www.w3.org/2000/svg';
const STORE=DEMO?'vec2laser.demo.project.1':'vec2laser.studio.project.1';
const MAX_PROJECT=24_000_000;
const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
const rad=Math.PI/180;
const stage=$('stage'), artwork=$('art'), selectionLayer=$('selection');
const drawRulers=makeRulers(stage);
const store=makeStore();
const view={zoom:1,dx:0,dy:0};
let artworkClipboard=null;
let viewPlan=null,benchReady=false,previewArtwork=false;
const expandedGroups=new Set();
let scopePath=[], selection=new Set(), gesture=null, pendingDialog=null, saveTimer=0, space=false, busy=false;
const glyph={rect:'▭',ellipse:'◯',line:'╱',text:'T',svg:'◇',image:'▧',group:'▣'};
function set(el,key,value){if(el.getAttribute(key)!==String(value))el.setAttribute(key,value);}
function attrs(el,values){for(const [k,v] of Object.entries(values))set(el,k,v);return el;}
function svg(name,values={},content){const el=document.createElementNS(svgNS,name);attrs(el,values);if(content!==undefined)el.textContent=content;return el;}
function html(name,content){const el=document.createElement(name);if(content!==undefined)el.textContent=content;return el;}
const iconPaths={
  grip:'M9 5h.01 M15 5h.01 M9 12h.01 M15 12h.01 M9 19h.01 M15 19h.01',
  eye:'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  eyeOff:'M3 3l18 18 M10 6.2c.6-.1 1.3-.2 2-.2 6.5 0 10 6 10 6a17 17 0 0 1-3.5 3.8 M15 17.6c-1 .3-2 .4-3 .4C5.5 18 2 12 2 12a17 17 0 0 1 4.1-4.1',
  lock:'M6 10h12v10H6z M8 10V7a4 4 0 0 1 8 0v3 M12 14v2',
  unlock:'M6 10h12v10H6z M8 10V7a4 4 0 0 1 7.7-1.5 M12 14v2',
  chevron:'M9 6l6 6-6 6',
  edit:'M4 20l4-.8L20 7l-3-3L5 16l-1 4z M14.5 6.5l3 3'
};
function icon(name){const el=svg('svg',{viewBox:'0 0 24 24',width:16,height:16,'aria-hidden':'true',fill:'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round'});el.append(svg('path',{d:iconPaths[name]}));return el;}
function iconButton(name,label){const b=html('button');b.type='button';b.title=label;b.setAttribute('aria-label',label);b.append(icon(name));return b;}
let studioStatusTimer;
function status(msg){
  $('bench-status').textContent=msg;
  $('status').textContent=atBench()?'':msg;
  clearTimeout(studioStatusTimer);
  studioStatusTimer=setTimeout(()=>{$('status').textContent='';},4200);
}
const addsToSelection=e=>e.ctrlKey||e.metaKey||e.shiftKey;
const atBench=()=>document.body.classList.contains('at-workbench');
function changeWorkspace(workbench,writeHistory=true){
  if(busy||machineBusy(machine.state)||workbench===atBench())return;
  if(gesture)stopGesture(false);
  if(benchDrag)finishBenchDrag();
  if(workbench){
    try{if(!canvasVectors.finishForHandoff()){status('Finish or cancel the current Pen path before leaving.');return;}}
    catch(error){status(messageFor(error));return;}
    previewArtwork=true;
  }else canvasVectors.cancel();
  $('job-arm').checked=false;
  setMobileTools(false);
  document.body.classList.toggle('at-workbench',workbench);
  const hash=workbench?'#workbench':'#design';
  if(writeHistory&&location.hash!==hash)history.pushState(null,'',hash);
  if(workbench){
    benchPicked.clear(); for(const id of selection)benchPicked.add(id);
    refreshBench();
    $('open-studio').focus({preventScroll:true});
  }else{
    const picked=selectedBench();
    if(picked.length){
      scopePath=picked[0].parents.slice();
      for(const row of picked){
        const mismatch=scopePath.findIndex((id,i)=>row.parents[i]!==id);
        if(mismatch>=0)scopePath.length=mismatch;
      }
      for(const id of scopePath)expandedGroups.add(id);
      selection=new Set(picked.map(row=>row.parents[scopePath.length]??row.owner??row.n.id));
    }
    refresh();focusCanvas();
  }
}
function setMobileTools(on){
  document.body.classList.toggle('mobile-tools',on);
  $('tools-toggle').setAttribute('aria-expanded',String(on));
  if(on)$('tools-close').focus({preventScroll:true});
}
const identityMatrix=[1,0,0,1,0,0];
function designScope(doc=store.doc,path=scopePath){
  let items=doc.items,matrix=identityMatrix;
  const parents=[];
  for(const id of path){
    const group=items.find(n=>n.id===id&&!n.hidden&&!n.locked&&n.opacity!==0&&n.children);
    if(!group)break;
    parents.push(group);
    items=group.children;
    matrix=multiply(matrix,nodeMatrix(group));
  }
  return {items,matrix,parents};
}
const selected=()=>designScope().items.filter(n=>selection.has(n.id)&&!n.hidden);
const editable=()=>selected().filter(n=>!n.locked);
const single=()=>selected().length===1?selected()[0]:null;
function cleanSelection(){
  scopePath=designScope().parents.map(n=>n.id);
  selection=new Set(selected().map(n=>n.id));
}
function designRow(id,items=store.doc.items,parents=[]){
  if(!id)return null;
  for(const n of items){
    if(n.id===id)return {n,parents};
    if(n.children){
      const child=designRow(id,n.children,[...parents,n]);
      if(child)return child;
    }
  }
  return null;
}
function openGroup(n){
  canvasVectors.cancel();
  expandedGroups.add(n.id);
  scopePath=[...scopePath,n.id];
  setSelection([]);
}
function closeGroup(){
  canvasVectors.cancel();
  const id=scopePath.at(-1);
  scopePath=scopePath.slice(0,-1);
  setSelection(id?[id]:[]);
}
function focusCanvas(){stage.focus({preventScroll:true});}
function zoomFit(){view.zoom=1;view.dx=0;view.dy=0;draw();}
function fitSelected(){
  const scope=designScope(),box=artboardSelectionBounds(scope.items,selected().map(n=>n.id),scope.matrix);
  if(!box)return;
  const {width,height}=stage.getBoundingClientRect();
  const rail=innerWidth>720?$('editor-tools').offsetWidth+32:0;
  if(width<=0||height<=0)return;
  const base=canvasViewBox(width,height,store.doc.width,store.doc.height,rail);
  const targetScale=Math.min(Math.max(60,width-rail-104)/Math.max(1,box.w),Math.max(60,height-132)/Math.max(1,box.h));
  view.zoom=clamp(targetScale*base[2]/width,.2,8);
  view.dx=box.x-store.doc.width/2;view.dy=box.y-store.doc.height/2;
  if(innerWidth<=720)setMobileTools(false);
  draw();focusCanvas();
}
function copySelected(cut=false){
  const scope=designScope(), layers=copyLayers(scope.items,editable().map(n=>n.id));
  if(!layers.length)return;
  artworkClipboard={layers,source:scopePath.join('/'),offset:0};
  if(cut)actions.delete();
  else refresh();
  status(`${cut?'Cut':'Copied'} ${layers.length} ${layers.length===1?'layer':'layers'}`);
}
function pasteSelected(){
  if(!artworkClipboard)return;
  const {layers,source}=artworkClipboard;
  const offset=artworkClipboard.offset+5;
  let dx=offset,dy=offset;
  if(source!==scopePath.join('/')){
    const box=selectionBounds({items:layers},layers.map(n=>n.id)), center=designCenter();
    dx=center.x-box.x+offset-5;dy=center.y-box.y+offset-5;
  }
  commit(doc=>{selection=new Set(pasteLayers(designScope(doc).items,layers,dx,dy));},`Pasted ${layers.length} ${layers.length===1?'layer':'layers'}`);
  artworkClipboard.offset=offset;
}
function messageFor(error){return error instanceof Error?error.message:String(error);}
function safeRenderSource(node){
  const prefix=node.type==='svg'?/^data:image\/svg\+xml;base64,/:/^data:image\/(?:png|jpeg|webp|gif|bmp);base64,/;
  return typeof node.src==='string'&&prefix.test(node.src);
}
function defaultNode(type,fields={}){
  return {id:uid(),name:({text:'Text',rect:'Rectangle',ellipse:'Ellipse',line:'Line'})[type]??'Artwork',type,
    ...designCenter(),w:60,h:35,angle:0,fill:'#164f84',stroke:'#123c69',appearance:'fill',mode:['image','text'].includes(type)?'engrave':'ignore',strokeWidth:.7,...fields};
}
function paintNode(node,hit=false,inlineSVG=false){
  if(node.hidden||node.opacity===0)return null;
  const g=svg('g',{transform:'matrix('+nodeMatrix(node).join(' ')+')'});
  if(hit)g.dataset.id=node.id;
  const {w,h,type}=node;
  if(node.opacity!==undefined)set(g,'opacity',node.opacity);
  if(node.locked&&hit)g.classList.add('not-a-hit');
  if(type==='group'){
    const contents=renderDesignClip(g,node,svg);
    for(const child of maskContent(node)){
      const rendered=paintNode(child,hit,inlineSVG);
      if(rendered)contents.append(rendered);
    }
    return g;
  }
  const colors={fill:node.appearance==='outline'?'none':node.fill??'#164f84',stroke:node.appearance==='fill'?'none':node.stroke??'#123c69','stroke-width':node.strokeWidth??.7,'stroke-linejoin':'round'};
  const box={x:-w/2,y:-h/2,width:w,height:h};
  if(type==='svg'&&(hit||inlineSVG)&&safeRenderSource(node)){
    // Keep imported paths as SVG geometry in the exported design.
    const image=inlineVectorSource(node.src);
    const mediaW=Number(image.getAttribute('width')),mediaH=Number(image.getAttribute('height'));
    const transform=[w/mediaW,0,0,h/mediaH,-w/2,-h/2];
    g.append(attrs(svg('g'),{transform:'matrix('+transform.join(' ')+')'}));
    g.lastChild.append(image);
  }else if(type==='image'||type==='svg'){
    if(safeRenderSource(node)){
      const image=svg('image',{...box,href:node.src,preserveAspectRatio:'none'});
      if(type==='image'&&node.raster&&(node.raster.brightness||node.raster.contrast||node.raster.invert||node.raster.threshold)){
        const key='tone-'+uid(),def=svg('defs'),filter=svg('filter',{id:key,'color-interpolation-filters':'sRGB'}),x=svg('feComponentTransfer');
        const t=node.raster;
        if(t.threshold>0)filter.append(svg('feColorMatrix',{type:'matrix',values:'0.2126 0.7152 0.0722 0 0   0.2126 0.7152 0.0722 0 0   0.2126 0.7152 0.0722 0 0   0 0 0 1 0'}));
        const c=1+(t.contrast??0)/100,b=(t.brightness??0)/100;
        for(const k of ['R','G','B'])x.append(svg('feFunc'+k,{type:'linear',slope:t.invert?-c:c,intercept:t.invert?1-b-(1-c)/2:b+(1-c)/2}));
        filter.append(x);
        if(t.threshold>0){
          const step=svg('feComponentTransfer');
          const vals=Array.from({length:256},(_,i)=>i<t.threshold?'0':'1').join(' ');
          for(const k of ['R','G','B'])step.append(svg('feFunc'+k,{type:'discrete',tableValues:vals}));
          filter.append(step);
        }
        def.append(filter);g.append(def);
        set(image,'filter','url(#'+key+')');
      }
      g.append(image);
    }
  } else if(type==='text'){
    const d=textOutline(node);
    if(d!==null)g.append(svg('path',{...colors,d,'aria-label':node.text??'Text'}));
    else {
    const lines=(node.text??'Text').split('\n').slice(0,40), lineH=h/Math.max(1,lines.length);
    lines.forEach((value,i)=>g.append(svg('text',{...colors,x:0,y:-h/2+lineH*(i+.73),'font-size':lineH*.88,'font-family':['sans-serif','serif','monospace'].includes(node.font)?node.font:'sans-serif','font-weight':'650','text-anchor':'middle',textLength:w,lengthAdjust:'spacingAndGlyphs'},value||' ')));
    }
  } else if(type==='rect'||type==='rectangle'){
    g.append(svg('path',{...colors,d:roundedRectPath(box.x,box.y,w,h,node.rx??2,node.cornerSmoothing??0)}));
  } else if(type==='ellipse'||type==='circle'){
    g.append(svg('ellipse',{...colors,rx:w/2,ry:h/2}));
  } else if(type==='line'){
    g.append(svg('line',{...colors,stroke:node.stroke??'#123c69','stroke-linecap':'round',x1:-w/2,y1:h/2,x2:w/2,y2:-h/2}));
  }
  if(hit&&!node.locked)addPickMargins(g);
  return g;
}
const shapeSelector='path,rect,line,ellipse,circle,polygon,polyline';
function addPickMargins(group){
  for(const shape of group.querySelectorAll(shapeSelector)){
    if(shape.closest('defs,clipPath,mask,marker,symbol,pattern')||shape.getAttribute('display')==='none'||shape.getAttribute('visibility')==='hidden')continue;
    const h=shape.cloneNode(false);h.removeAttribute('id');
    h.setAttribute('class','hit-stroke');h.setAttribute('aria-hidden','true');
    shape.before(h);
  }
}
function draw(){
  const {width:w,height:h}=store.doc;
  const rect=stage.getBoundingClientRect();
  const rail=innerWidth>720?$('editor-tools').offsetWidth+32:0;
  const frame=canvasViewBox(rect.width,rect.height,w,h,rail,view.zoom,view.dx,view.dy);
  const mmPx=Math.max(1,rect.width)/frame[2];
  set(stage,'viewBox',frame.join(' '));
  drawRulers(rect.width,rect.height,rail);
  for(const key of ['paper','grid-cover'])attrs($(key),{width:w,height:h});
  set($('grid-cover'),'display',$('show-grid').checked?'inline':'none');
  // Reuse rendered nodes during pan, zoom and selection changes.
  if(renderedDoc!==store.doc||gesture?.kind==='scale'||gesture?.nodes?.some(n=>n.id===designScope().parents.at(-1)?.clipSource)){
    artwork.replaceChildren(...store.doc.items.map(n=>paintNode(n,true)).filter(Boolean));
    renderedDoc=store.doc;
    renderedNodes=new Map([...artwork.querySelectorAll('[data-id]')].map(el=>[el.dataset.id,el]));
  } else if(gesture?.kind==='move'||gesture?.kind==='rotate'){
    for(const node of gesture.nodes){
      const el=renderedNodes.get(node.id);
      if(el)set(el,'transform','matrix('+nodeMatrix(node).join(' ')+')');
    }
  }
  selectionLayer.replaceChildren();
  if(viewPlan?.canvas)return;
  if(canvasVectors.paint(selectionLayer))return;
  if(gesture?.kind==='marquee'&&gesture.box){
    const {x,y,w,h}=gesture.box;
    selectionLayer.append(svg('rect',{x,y,width:w,height:h,class:'marquee-box',transform:'matrix('+designScope().matrix.join(' ')+')'}));
    return;
  }
  const scope=designScope(), picked=selected(), b=selectionBounds(scope,picked.map(n=>n.id));
  if(!b)return;
  const [a,c]=scope.matrix;
  const d=1/(mmPx*Math.hypot(a,c)), edit=editable(), primary=edit.length===1&&picked.length===1?edit[0]:null;
  const handles=svg('g',{transform:'matrix('+scope.matrix.join(' ')+')'});
  selectionLayer.append(handles);
  handles.append(svg('rect',{x:b.left,y:b.top,width:b.w,height:b.h,class:'selection-box'}));
  if(picked.length>1)for(const node of picked){
    const frame=node.type==='group'?bounds(node):null;
    const rect=frame?{x:frame.left,y:frame.top,width:frame.w,height:frame.h}:
      {x:-node.w/2,y:-node.h/2,width:node.w,height:node.h,transform:'matrix('+nodeMatrix(node,false).join(' ')+')'};
    handles.append(svg('rect',{...rect,class:'selection-member','data-selected-layer':node.id}));
  }
  if(!edit.length)return;
  // The full edge is a hit target; its center handle also works on touch.
  for(const [handle,x1,y1,x2,y2] of [
    ['n',b.left,b.top,b.right,b.top],['s',b.left,b.bottom,b.right,b.bottom],
    ['w',b.left,b.top,b.left,b.bottom],['e',b.right,b.top,b.right,b.bottom]
  ]){
    if((handle==='n'||handle==='s'?b.h:b.w)<.01)continue;
    handles.append(svg('line',{x1,y1,x2,y2,'data-handle':handle,class:'selection-edge'}),
      svg('rect',{x:(x1+x2)/2-3*d,y:(y1+y2)/2-3*d,width:6*d,height:6*d,rx:1.6*d,'data-handle':handle,class:'selection-handle'}));
  }
  for(const [x,y,handle] of [[b.left,b.top,'nw'],[b.right,b.top,'ne'],[b.left,b.bottom,'sw'],[b.right,b.bottom,'se']]){
    handles.append(svg('rect',{x:x-4*d,y:y-4*d,width:8*d,height:8*d,rx:1.6*d,'data-handle':handle,class:'selection-handle'}));
  }
  if(primary){
    handles.append(svg('line',{x1:b.x,y1:b.top,x2:b.x,y2:b.top-21*d,class:'selection-box'}),
      svg('circle',{cx:b.x,cy:b.top-25*d,r:5*d,'data-handle':'rotate',class:'selection-handle rotation-handle'}));
  }
}
let renderedDoc=null, renderedNodes=new Map();
function setField(id,value){const f=$(id);if(document.activeElement!==f)f.value=value??'';}
function hex(value,fallback){return /^#[0-9a-f]{6}$/i.test(value??'')?value:fallback;}
function refresh(){
  if(viewPlan&&viewPlan.doc!==store.doc){clearJob();$('job-arm').checked=false;$('job-notice').hidden=true;$('job-notice').textContent='Artwork changed. Generate a fresh toolpath.';}
  cleanSelection();canvasVectors.sync();draw();
  if(benchReady&&atBench())refreshBench();
  const nodes=selected(), editing=editable(), n=single(), scope=designScope(), b=selectionBounds(scope,nodes.map(x=>x.id));
  const rows=[];
  const layerRows=(items,depth=0,blocked=false,parent='',clipSource=null)=>{
    for(const node of [...items].reverse()){
      const li=html('li');li.className='layer'+(selection.has(node.id)?' selected':'');
      li.style.setProperty('--layer-depth',Math.min(depth,6));
      li.dataset.designLayer=node.id;li.dataset.designParent=parent;
      const grip=iconButton('grip','Reorder '+node.name+' (Up or Down)');
      grip.dataset.designGrip=node.id;grip.disabled=blocked||!!node.locked||items.length<2;
      makeLayerGrip(grip,li,items.map(n=>n.id).reverse());
      const select=html('button');select.dataset.layer=node.id;select.setAttribute('aria-pressed',String(selection.has(node.id)));
      select.title=node.name;select.disabled=blocked||!!node.hidden;
      const symbol=html('span',glyph[node.type]??'◇');symbol.className='layer-type';symbol.setAttribute('aria-hidden','true');
      select.append(symbol,document.createTextNode(node.name+(node.id===clipSource?' · Mask shape':'')));
      const expanded=expandedGroups.has(node.id);
      const disclosure=node.children?iconButton('chevron',(expanded?'Collapse ':'Expand ')+node.name):html('span');
      if(node.children){
        disclosure.dataset.expand=node.id;disclosure.setAttribute('aria-expanded',String(expanded));
        li.classList.toggle('group-in-scope',scopePath.includes(node.id));
      }
      const show=iconButton(node.hidden?'eyeOff':'eye',(node.hidden?'Show ':'Hide ')+node.name);show.dataset.visibility=node.id;
      const lock=iconButton(node.locked?'lock':'unlock',(node.locked?'Unlock ':'Lock ')+node.name);lock.dataset.lock=node.id;
      show.disabled=lock.disabled=blocked;
      show.classList.toggle('is-toggled',!!node.hidden);lock.classList.toggle('is-toggled',!!node.locked);
      li.append(grip,disclosure,select,show,lock);rows.push(li);
      if(expanded&&node.children)layerRows(node.children,depth+1,blocked||node.hidden||node.locked,node.id,node.clipSource);
    }
  };
  layerRows(store.doc.items);
  const a=document.activeElement, focusAttr=['layer','visibility','lock','expand','designGrip'].find(key=>a?.dataset?.[key]);
  const focusKey=a?.dataset?.[focusAttr];
  $('layers').replaceChildren(...rows);
  if(focusKey)[...$('layers').querySelectorAll('button')].find(k=>k.dataset[focusAttr]===focusKey)?.focus({preventScroll:true});
  $('layer-count').textContent=store.doc.items.length;
  // The tree is the navigation affordance: expanded groups stay in place,
  // and clicking their row selects the group again.
  $('selection-count').textContent=nodes.length?nodes.length+' selected':'';
  $('properties').hidden=!nodes.length;$('nothing-selected').hidden=!!nodes.length;
  $('object-name-row').hidden=!n;$('angle-row').hidden=!n;
  $('text-fields').hidden=n?.type!=='text';
  $('paint-fields').hidden=!n||!['text','line','ellipse','rect','circle','rectangle'].includes(n.type);
  $('image-fields').hidden=n?.type!=='image';
  $('corner-fields').hidden=!['rect','rectangle'].includes(n?.type)&&!canvasVectors.roundable(n);
  $('vector-open').hidden=!['svg','text'].includes(n?.type);
  $('vector-open').textContent=n?.type==='text'?'Convert to outlines':stage.classList.contains('points-active')?'Done editing points':'Edit vector points';
  $('vector-open').disabled=!n||n.locked||(n.type==='text'&&!textOutline(n));
  setField('corner-radius',n?.rx??(n?.type==='svg'?0:2));setField('corner-smoothing',Math.round((n?.cornerSmoothing??0)*100));
  if(n){
    for(const key of ['brightness','contrast','threshold']){
      const value=n.raster?.[key]??0;setField(key,value);$(key+'-value').textContent=key==='threshold'&&!value?'Off':value;
    }
    $('invert').checked=n.raster?.invert??false;
  }
  $('alignment').hidden=editing.length<2;
  const artboardBox=artboardSelectionBounds(scope.items,editing.map(n=>n.id),scope.matrix);
  for(const [key,val] of Object.entries({name:n?.name,x:artboardBox?.left,y:artboardBox?.top,w:n?.w??b?.w,h:n?.h??b?.h,angle:n?.angle,text:n?.text,font:n?.font,mode:n?.appearance??'fill'}))setField(key+'-prop',typeof val==='number'?Math.round(val*100)/100:val);
  setField('fill-prop',hex(n?.fill,'#164f84'));setField('stroke-prop',hex(n?.stroke,'#123c69'));
  for(const f of $('properties').querySelectorAll('input,textarea,select'))f.disabled=!editing.length;
  setField('project-name',store.doc.name);setField('board-w',store.doc.width);setField('board-h',store.doc.height);
  for(const button of document.querySelectorAll('[data-action]')){
    const name=button.dataset.action;
    if(name==='undo')button.disabled=!store.canUndo;
    if(name==='redo')button.disabled=!store.canRedo;
    if(name==='group')button.disabled=editing.length<2;
    if(name==='mask')button.disabled=!maskCandidate(scope.items,editing.map(n=>n.id))||editing.some(n=>n.id===scope.parents.at(-1)?.clipSource);
    if(name==='unmask')button.disabled=!editing.some(n=>n.clipSource);
    if(name==='ungroup')button.disabled=!editing.some(x=>x.type==='group');
    if(['duplicate','delete','copy','cut'].includes(name))button.disabled=!editing.length;
    if(name==='paste')button.disabled=!artworkClipboard;
    if(name==='fit-selection')button.disabled=!nodes.length;
  }
}
function persist(){clearTimeout(saveTimer);saveTimer=setTimeout(()=>{
  try{const content=JSON.stringify({version:1,doc:store.doc});localStorage.setItem(STORE,content);}
  catch{status('Browser storage is full or unavailable. Use Save project.');}
},240);}
function commit(fn,msg){if(gesture)stopGesture(false);const result=store.commit(doc=>{const value=fn(doc);normalizeProject(doc);return value;});refresh();persist();if(msg)status(msg);return result;}
function setSelection(ids){selection=new Set(ids);refresh();}
function pick(id,add){
  const row=designRow(id);
  if(!row||row.n.hidden||row.parents.some(n=>n.hidden||n.locked||n.opacity===0))return;
  const path=row.parents.map(n=>n.id);
  if(path.length!==scopePath.length||path.some((value,i)=>value!==scopePath[i])){
    scopePath=path;selection.clear();
  }
  for(const parent of path)expandedGroups.add(parent);
  if(add){if(selection.has(id))selection.delete(id);else selection.add(id);}else selection=new Set([id]);
  refresh();
}
function applySelection(fn,msg){
  const ids=editable().map(n=>n.id);if(!ids.length)return;
  commit(doc=>{
    const scope=designScope(doc), result=fn(scope,ids);
    if(Array.isArray(result))selection=new Set(result);
    // Deleting the last child removes the empty container as well.
    let items=scope.items;
    for(const g of [...scope.parents].reverse()){
      g.children=items;
      if(g.clipSource&&!items.some(n=>n.id===g.clipSource))delete g.clipSource;
      if(items.length)return;
      const row=designRow(g.id,doc.items);
      const parent=row.parents.at(-1);
      items=(parent?.children??doc.items).filter(n=>n.id!==g.id);
    }
    doc.items=items;
  },msg);
}
function centeredSize(type){return type==='text'?{w:naturalTextWidth('Your text','sans-serif',18)??64,h:18,textFit:true,text:'Your text',font:'sans-serif',name:'Text'}:type==='line'?{w:62,h:32,appearance:'outline'}:type==='ellipse'?{w:46,h:32}:{};}
function insert(type){
  if(type==='vector'){leaveCanvasPreview();if(innerWidth<=720)setMobileTools(false);canvasVectors.pen();return;}
  canvasVectors.cancel();
  const n=defaultNode(type,centeredSize(type));
  commit(d=>{designScope(d).items.push(n);selection=new Set([n.id]);},'Added '+n.name.toLowerCase());
  if(type==='text'){$('text-prop').focus();$('text-prop').select();}else focusCanvas();
}
function coords(event){const p=stage.createSVGPoint();p.x=event.clientX;p.y=event.clientY;return p.matrixTransform(stage.getScreenCTM().inverse());}
function toScope(point){return new DOMPoint(point.x,point.y).matrixTransform(new DOMMatrix(designScope().matrix).inverse());}
function designCenter(){
  const center={x:store.doc.width/2,y:store.doc.height/2};
  if(atBench()||!scopePath.length)return center;
  const scope=designScope(),group=scope.parents.at(-1),stencil=group?.children.find(n=>n.id===group.clipSource);
  const local=stencil??selectionBounds(scope,scope.items.filter(n=>!n.hidden&&n.opacity!==0).map(n=>n.id));
  return local?{x:local.x,y:local.y}:{x:0,y:0};
}
function editCoords(event){return toScope(coords(event));}
function applyScale(nodes,b,sx,sy){
  if(Math.abs(sx-sy)>1e-6)for(const n of nodes)if(n.type==='text')n.textFit=false;
  for(const n of nodes){
    const [a,c,bx,d]=nodeMatrix(n,false);
    // Decompose the scaled artwork axes instead of forcing rotated layers to
    // resize uniformly. Their opposite selection edge thus stays anchored.
    const A=a*sx,C=c*sy,B=bx*sx,D=d*sy;
    const wScale=Math.hypot(A,C),cos=A/wScale,sin=C/wScale;
    const hScale=cos*D-sin*B;
    n.x=b.x+(n.x-b.x)*sx;n.y=b.y+(n.y-b.y)*sy;
    n.w=n.w?Math.max(.5,n.w*wScale):0;n.h=n.h?Math.max(.5,n.h*hScale):0;
    n.angle=Math.atan2(sin,cos)/rad;
    const shear=(cos*B+sin*D)/hScale;
    if(Math.abs(shear)>1e-10)n.shear=shear;else delete n.shear;
  }
}
function startGesture(event,kind,base={}){
  if(gesture)return;
  const start=kind==='pan'?coords(event):editCoords(event), ids=editable().map(n=>n.id);
  gesture={kind,start,ids,id:event.pointerId,clientX:event.clientX,clientY:event.clientY,...base};
  if(!['pan','marquee'].includes(kind)){
    store.begin();
    const moving=new Set(ids);
    gesture.nodes=designScope().items.filter(n=>moving.has(n.id));
    gesture.original=gesture.nodes.map(n=>({...n}));
  }
  stage.setPointerCapture(event.pointerId);
}
function stopGesture(accept){
  if(!gesture)return;
  const current=gesture;gesture=null;
  if(stage.hasPointerCapture(current.id))stage.releasePointerCapture(current.id);
  if(current.kind==='marquee'){
    if(accept&&current.box&&current.box.w>0&&current.box.h>0){
      const m=current.box;
      selection=new Set([...current.previous,...designScope().items.filter(n=>!n.hidden&&!n.locked&&(()=>{
        const b=bounds(n);return b.left>=m.x&&b.top>=m.y&&b.right<=m.x+m.w&&b.bottom<=m.y+m.h;
      })()).map(n=>n.id)]);
    }else if(accept)selection=new Set(current.previous);
  }else if(current.kind==='pan'){
    stage.classList.remove('is-panning');
    if(accept&&current.clearOnClick&&!current.dragged)selection.clear();
  }else{if(accept)store.finish();else store.cancel();persist();}
  refresh();
}
function scopeHit(target){
  const deepest=target?.closest('[data-id]')?.dataset.id,row=designRow(deepest);
  if(!row||scopePath.some((id,i)=>row.parents[i]?.id!==id))return null;
  return row.parents[scopePath.length]?.id??row.n.id;
}
stage.addEventListener('pointerdown',event=>{
  if(busy||machineBusy(machine.state)||gesture||![0,1].includes(event.button))return;
  if(viewPlan){clearJob();$('job-arm').checked=false;draw();}
  event.preventDefault();focusCanvas();
  const startPan=()=>{
    const inverse=stage.getScreenCTM().inverse();
    startGesture(event,'pan',{dx:view.dx,dy:view.dy,pixel:Math.hypot(inverse.a,inverse.b)});
    stage.classList.add('is-panning');
  };
  if(event.button===1||space||event.altKey){startPan();return;}
  if(canvasVectors.down(event))return;
  const additive=addsToSelection(event);
  const handle=event.ctrlKey||event.metaKey?null:event.target.dataset.handle;
  if(handle){
    const ids=editable().map(n=>n.id), b=selectionBounds(designScope(),ids);
    if(b)startGesture(event,handle==='rotate'?'rotate':'scale',{box:b,handle});
    return;
  }
  let hit=event.target;
  if(additive&&selectionLayer.contains(hit))hit=document.elementsFromPoint(event.clientX,event.clientY).find(el=>artwork.contains(el)&&el.closest('[data-id]'));
  const id=scopeHit(hit);
  if(!id){
    if(additive)startGesture(event,'marquee',{previous:[...selection]});
    else{startPan();gesture.clearOnClick=true;}
    return;
  }
  if(additive){pick(id,true);return;}
  if(!selection.has(id))pick(id,false);
  startGesture(event,'move');
});
stage.addEventListener('pointermove',event=>{
  if(!gesture){canvasVectors.move(event);return;}
  if(gesture.id!==event.pointerId)return;
  const g=gesture;
  if(g.kind==='pan'){
    if(!g.dragged&&Math.hypot(event.clientX-g.clientX,event.clientY-g.clientY)<3)return;
    g.dragged=true;view.dx=g.dx-(event.clientX-g.clientX)*g.pixel;view.dy=g.dy-(event.clientY-g.clientY)*g.pixel;draw();return;}
  const p=editCoords(event);
  if(g.kind==='marquee'){
    g.box={x:Math.min(p.x,g.start.x),y:Math.min(p.y,g.start.y),w:Math.abs(p.x-g.start.x),h:Math.abs(p.y-g.start.y)};
    draw();return;
  }
  const nodes=g.nodes;
  nodes.forEach((node,i)=>Object.assign(node,g.original[i]));
  if(g.kind==='move'){
    let x=p.x-g.start.x,y=p.y-g.start.y;
    if($('snap').checked&&g.original.length){const n=g.original[0];x=Math.round((n.x+x)/5)*5-n.x;y=Math.round((n.y+y)/5)*5-n.y;}
    if(event.shiftKey){if(Math.abs(x)>Math.abs(y))y=0;else x=0;}
    for(const n of nodes){n.x+=x;n.y+=y;}
  } else if(g.kind==='rotate'){
    const n=nodes[0], b=g.box;
    let a=n.angle+(Math.atan2(p.y-b.y,p.x-b.x)-Math.atan2(g.start.y-b.y,g.start.x-b.x))/rad;
    n.angle=event.shiftKey?Math.round(a/15)*15:a;
  } else {
    const b=g.box, {handle}=g, horizontal=/[ew]/.test(handle),vertical=/[ns]/.test(handle);
    const ax=!horizontal?b.x:handle.includes('w')?b.right:b.left;
    const ay=!vertical?b.y:handle.includes('n')?b.bottom:b.top;
    const dx=(handle.includes('w')?-1:1)*b.w,dy=(handle.includes('n')?-1:1)*b.h;
    let sx=clamp(horizontal&&Math.abs(dx)>.01?1+(p.x-g.start.x)/dx:1,.03,30);
    let sy=clamp(vertical&&Math.abs(dy)>.01?1+(p.y-g.start.y)/dy:1,.03,30);
    if($('aspect').checked||event.shiftKey){const factor=Math.abs(sx-1)>Math.abs(sy-1)?sx:sy;sx=sy=factor;}
    applyScale(nodes,{x:ax,y:ay},sx,sy);
  }
  draw();
});
for(const evt of ['pointerup','pointercancel','lostpointercapture'])stage.addEventListener(evt,event=>{if(gesture?.id===event.pointerId)stopGesture(evt==='pointerup');else canvasVectors.end(event,evt==='pointerup');});
function zoom(delta,mouse=null){
  const previous=view.zoom, anchor=mouse?coords(mouse):null;view.zoom=clamp(view.zoom*delta,.2,8);
  if(previous===view.zoom)return;draw();
  if(anchor){const after=coords(mouse);view.dx+=anchor.x-after.x;view.dy+=anchor.y-after.y;draw();}
}
stage.addEventListener('wheel',e=>{e.preventDefault();zoom(Math.exp(-clamp(e.deltaY,-150,150)/650),e);},{passive:false});
new ResizeObserver(draw).observe(stage);
function makeLayerGrip(grip,row,displayOrder){
  const id=row.dataset.designLayer,parent=row.dataset.designParent,list=$('layers');
  const reorder=(target,after)=>{
    if(!target||target===id||busy||machineBusy(machine.state))return;
    commit(doc=>{
      const siblings=parent?designRow(parent,doc.items)?.n.children:doc.items;
      const from=siblings?.findIndex(n=>n.id===id)??-1;
      if(from<0||!siblings.some(n=>n.id===target))return;
      const [node]=siblings.splice(from,1);
      const to=siblings.findIndex(n=>n.id===target);
      // The list is front to back; the document paints back to front.
      siblings.splice(to+(after?0:1),0,node);
    },'Reordered layers');
  };
  grip.onkeydown=e=>{
    const delta=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0;
    if(!delta)return;
    const target=displayOrder[displayOrder.indexOf(id)+delta];
    if(target){e.preventDefault();e.stopPropagation();reorder(target,delta>0);}
  };
  grip.onpointerdown=e=>{
    if(grip.disabled||!e.isPrimary||e.button!==0||busy||machineBusy(machine.state))return;
    const start=e.clientY;
    grip.setPointerCapture(e.pointerId);
    let target=null,after=false,moved=false;
    const clear=()=>target?.classList.remove('layer-insert-before','layer-insert-after');
    grip.onpointermove=m=>{
      if(!moved&&Math.abs(m.clientY-start)<4)return;
      moved=true;row.classList.add('layer-dragging');clear();
      const bounds=list.getBoundingClientRect();
      if(m.clientY<bounds.top+16)list.scrollTop-=12;
      if(m.clientY>bounds.bottom-16)list.scrollTop+=12;
      const over=document.elementFromPoint(m.clientX,m.clientY)?.closest('[data-design-layer]');
      target=over!==row&&over?.dataset.designParent===parent?over:null;
      if(!target)return;
      const rect=target.getBoundingClientRect();
      after=m.clientY>rect.top+rect.height/2;
      target.classList.add(after?'layer-insert-after':'layer-insert-before');
    };
    const finish=accepted=>{
      clear();row.classList.remove('layer-dragging');
      grip.onpointermove=grip.onpointerup=grip.onpointercancel=grip.onlostpointercapture=null;
      if(accepted&&moved)reorder(target?.dataset.designLayer,after);
    };
    grip.onpointerup=()=>finish(true);
    grip.onpointercancel=grip.onlostpointercapture=()=>finish(false);
  };
}
$('layers').addEventListener('click',e=>{
  const button=e.target.closest('button');if(!button)return;
  const {layer,visibility,lock,expand}=button.dataset;
  if(expand){
    if(expandedGroups.has(expand)){
      expandedGroups.delete(expand);
      const at=scopePath.indexOf(expand);
      if(at>=0){canvasVectors.cancel();scopePath=scopePath.slice(0,at);setSelection([expand]);return;}
    }else expandedGroups.add(expand);
    refresh();
  }else if(layer)pick(layer,addsToSelection(e));
  else if(visibility||lock)commit(d=>{const {n}=designRow(visibility??lock,d.items);if(visibility)n.hidden=!n.hidden;else n.locked=!n.locked;});
});
const propKeys=['name','x','y','w','h','angle','text','font','mode','fill','stroke'];
for(const key of propKeys){
  $(key+'-prop').addEventListener('change',event=>{
    const input=event.currentTarget, source=single(), ids=editable().map(n=>n.id);
    if(!ids.length)return;
    const numeric=input.type==='number';
    if(numeric&&(input.value===''||!Number.isFinite(input.valueAsNumber))){input.blur();refresh();return;}
    const v=numeric?clamp(input.valueAsNumber,-1e5,1e5):input.value;
    commit(d=>{
      const scope=designScope(d),nodes=scope.items.filter(n=>ids.includes(n.id)), b=selectionBounds(scope,ids);
      if(key==='x'||key==='y'){
        moveSelectionToArtboard(scope.items,ids,scope.matrix,key,v);
      }else if(key==='w'||key==='h'){
        const old=source?.[key]??b[key],ratio=old>0?clamp(Math.max(.5,v)/old,.002,100):1;
        if(source){
          const n=nodes[0];n[key]=Math.max(.5,v);
          if($('aspect').checked){const other=key==='w'?'h':'w';n[other]=Math.max(.5,n[other]*ratio);}else if(n.type==='text')n.textFit=false;
        }else applyScale(nodes,b,$('aspect').checked||key==='w'?ratio:1,$('aspect').checked||key==='h'?ratio:1);
      }else if(source&&nodes.length===1){
        const n=nodes[0];if(['text','font'].includes(key)&&n[key]!==v)delete n.textOperations;
        n[key==='mode'?'appearance':key]=key==='angle'?((v%360)+360)%360:key==='name'?(v.trim()||'Untitled layer'):v;
        if(n.type==='text'&&n.textFit&&['text','font'].includes(key))n.w=Math.max(.5,naturalTextWidth(n.text,n.font,n.h)??n.w);
      }
    });
  });
}
for(const [id,key] of [['board-w','width'],['board-h','height'],['project-name','name']]){
  $(id).addEventListener('change',e=>{
    const value=e.target.value;
    if(key!=='name'&&(value===''||!Number.isFinite(Number(value)))){e.target.blur();refresh();return;}
    commit(d=>{d[key]=key==='name'?(value.trim()||'Untitled project'):clamp(Number(value),10,2000);});
  });
}
$('show-grid').addEventListener('change',()=>{draw();if(benchReady)renderJobPreview();});
function filename(){return store.doc.name.replace(/[^\p{L}\p{N}._ -]+/gu,'-').trim().slice(0,100)||'vec2laser';}
function serializeArtwork(){
  const {width:w,height:h}=store.doc;
  // createElementNS and XMLSerializer emit the namespace without a duplicate attribute.
  const svgOut=svg('svg',{width:w+'mm',height:h+'mm',viewBox:`0 0 ${w} ${h}`});
  for(const node of store.doc.items){const p=paintNode(node,false,true);if(p)svgOut.append(p);}
  return new XMLSerializer().serializeToString(svgOut);
}
async function pngExport(){
  const {width,height}=store.doc;
  const pxPerMM=Math.min(8,4096/Math.max(width,height),Math.sqrt(12_000_000/(width*height)));
  const c=document.createElement('canvas');c.width=Math.max(1,Math.round(width*pxPerMM));c.height=Math.max(1,Math.round(height*pxPerMM));
  const image=new Image(), url=URL.createObjectURL(new Blob([serializeArtwork()],{type:'image/svg+xml;charset=utf-8'}));
  try{
    image.src=url;await image.decode();
    c.getContext('2d').drawImage(image,0,0,c.width,c.height);
    const blob=await new Promise(resolve=>c.toBlob(resolve,'image/png'));
    if(!blob)throw new Error('PNG rendering failed.');
    downloadFile(filename()+'.png',blob);status(`Exported PNG · ${c.width} × ${c.height} pixels`);
  }finally{URL.revokeObjectURL(url);}
}
async function projectFrom(raw){
  const doc=normalizeProject(raw);
  if([doc.width,doc.height].some(n=>n<10||n>2000))throw new Error('Artboard dimensions must be 10–2,000 mm.');
  let count=0;const validated=new Map();
  async function visit(items){
    for(const node of items){
      if(++count>1200)throw new Error('This project has too many layers.');
      if(node.children)await visit(node.children);
      else if(node.type==='svg'||node.type==='image'){
        const key=node.type+' '+node.src;
        if(!validated.has(key))validated.set(key,await validateArtworkSource(node.src,node.type));
        node.src=validated.get(key);
        if(node.vectorBase){
          const baseKey='svg '+node.vectorBase;
          if(!validated.has(baseKey))validated.set(baseKey,await validateArtworkSource(node.vectorBase,'svg'));
          node.vectorBase=validated.get(baseKey);
        }
      }else if(!['rect','rectangle','ellipse','circle','line','text'].includes(node.type))throw new Error('Unsupported layer type: '+node.type);
    }
  }
  await visit(doc.items);
  delete doc.operations; // Legacy project settings cannot override this installation.
  return doc;
}
function replaceProject(doc){
  canvasVectors.cancel();scopePath=[];expandedGroups.clear();store.replace(doc);benchPicked.clear();showFrame=false;benchZoom=1;benchPan={x:0,y:0};selection.clear();zoomFit();refresh();persist();
}
function askReplace(title){
  if(!store.doc.items.length)return Promise.resolve(true);
  if(pendingDialog)return pendingDialog;
  $('replace-title').textContent=title;
  const dlg=$('replace');dlg.showModal();
  pendingDialog=new Promise(resolve=>{
    dlg.addEventListener('close',()=>{pendingDialog=null;resolve(dlg.returnValue==='confirm');dlg.returnValue='';},{once:true});
  });
  return pendingDialog;
}
async function runBusy(fn){
  if(busy)return;
  busy=true;if(benchReady)updateJob();
  try{await fn();}catch(e){status(messageFor(e));}
  finally{busy=false;if(benchReady)updateJob();}
}
async function importFiles(fileList,point=null){
  const files=[...fileList];if(!files.length)return;
  await runBusy(async()=>{
    status('Reading artwork…');
    const nodes=[],errors=[],anchor=point??designCenter();
    for(const [i,file] of files.slice(0,24).entries()){
      try{
        const data=await importArtwork(file);
        nodes.push(defaultNode(data.type,{...data,x:anchor.x+i*6,y:anchor.y+i*6}));
      }catch(e){errors.push(file.name+': '+messageFor(e));}
    }
    if(files.length>24)errors.push('Only the first 24 files were imported.');
    if(nodes.length)commit(d=>{designScope(d,atBench()?[]:scopePath).items.push(...nodes);normalizeProject(d);selection=new Set(nodes.map(n=>n.id));});
    status((nodes.length?`Imported ${nodes.length} ${nodes.length===1?'file':'files'}`:'Nothing imported')+(errors.length?' · '+errors.join(' · '):''));
  });
}
async function demo(){
  if(!await askReplace('Open the example design?'))return;
  await runBusy(async()=>{
    const [badge,ridge]=await Promise.all(['ridge.svg','ridge-dawn.jpg'].map(async name=>{
      const response=await fetch('./examples/'+name);
      if(!response.ok)throw Error('Example files are unavailable.');
      return importArtwork(new File([await response.blob()],name));
    }));
    const doc=blank('Ridge & Pine · Trail Collection',300,202);
    const rect=(name,x,y,w,h,fill,stroke,appearance='fill')=>defaultNode('rect',{name,x,y,w,h,fill,stroke,appearance,rx:3});
    const text=(name,text,x,y,w,h,fill,font='sans-serif',appearance='fill')=>defaultNode('text',{name,text,x,y,w,h,fill,stroke:fill,font,appearance});
    doc.items.push(rect('Trail sign background',150,98,258,145,'#fcf8f0','#d3ac83','both'),
      defaultNode('image',{...ridge,name:'Ridge dawn · JPEG',x:91,y:100,w:105,h:76}),
      text('Collection label','T R A I L   C O L L E C T I O N',209,48,75,5,'#7c5037'),
      text('Main title','Ridge & Pine',211,69,99,15,'#163a4e','serif'),
      defaultNode('svg',{...badge,name:'Mountain mark · SVG',mode:'score',x:211,y:108,w:55,h:55*badge.h/badge.w}),
      text('Location','A L P I N E   S E R I E S',212,143,69,5,'#32546a','sans-serif'),
      text('Footer','S T U D I O   E X A M P L E    /    0 1',150,183,91,5.4,'#32546a'));
    doc.items[0].mode='cut';
    replaceProject(doc);status('Sample loaded. Generate the toolpath or edit in Design Studio.');
  });
}
$('import-file').addEventListener('change',e=>{importFiles(e.target.files);e.target.value='';});
$('open-file').addEventListener('change',e=>{
  const file=e.target.files[0];e.target.value='';if(!file)return;
  runBusy(async()=>{
    if(file.size>MAX_PROJECT)throw new Error('Project exceeds the 24 MB opening limit.');
    const doc=await projectFrom(await file.text());
    if(!await askReplace('Open a different project?'))return;
    replaceProject(doc);status('Opened '+doc.name);
  });
});
$('workspace').addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files')){e.preventDefault();$('workspace').classList.add('drop');}});
$('workspace').addEventListener('dragleave',e=>{if(!$('workspace').contains(e.relatedTarget))$('workspace').classList.remove('drop');});
$('workspace').addEventListener('drop',e=>{e.preventDefault();$('workspace').classList.remove('drop');const p=editCoords(e);importFiles(e.dataTransfer.files,p);});
const actions={
  import:()=>$('import-file').click(),open:()=>$('open-file').click(),demo,
  workbench:()=>changeWorkspace(true),design:()=>changeWorkspace(false),
  new:async()=>{if(await askReplace('Start a new project?')){replaceProject(blank());status('New project');}},
  undo:()=>{if(store.undo()){refresh();persist();status('Undid last change');}},
  redo:()=>{if(store.redo()){refresh();persist();status('Redid change');}},
  group:()=>applySelection((scope,ids)=>group(scope,ids.filter(id=>id!==scope.parents.at(-1)?.clipSource)),'Grouped selection'),ungroup:()=>applySelection(ungroup,'Ungrouped selection'),
  mask:()=>applySelection(makeDesignMask,'Created clipping mask. Expand the mask group to edit its shape.'),
  unmask:()=>applySelection(releaseDesignMask,'Released clipping mask. All layers are visible again.'),
  duplicate:()=>applySelection(duplicate,'Duplicated selection'),
  copy:()=>copySelected(),cut:()=>copySelected(true),paste:pasteSelected,'fit-selection':fitSelected,
  delete:()=>applySelection((d,ids)=>{d.items=d.items.filter(n=>!ids.includes(n.id));return [];},'Deleted selection'),
  save:()=>{const content=JSON.stringify({version:1,doc:store.doc});if(new Blob([content]).size>MAX_PROJECT){status('Project exceeds the 24 MB save limit. Remove or reduce some artwork first.');return;}downloadFile(filename()+'.vec2laser',content,'application/json');status('Downloaded editable project');},
  svg:()=>runBusy(()=>{downloadFile(filename()+'.svg',serializeArtwork(),'image/svg+xml;charset=utf-8');status('Exported design SVG');}),
  png:()=>runBusy(pngExport),in:()=>zoom(1.2),out:()=>zoom(1/1.2),fit:zoomFit
};
document.addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(!button)return;
  if(busy||machineBusy(machine.state))return;
  try{
    if(button.dataset.action){
      const menu=button.closest('#export-menu,#bench-export');if(menu)menu.open=false;
      actions[button.dataset.action]?.();
    }else if(button.dataset.add)insert(button.dataset.add);
    else if(button.dataset.align)applySelection((d,ids)=>align(d,ids,button.dataset.align),'Aligned selection');
  }catch(error){status(messageFor(error));}
});
const popupMenus=['export-menu','bench-export'].map($);
function dismissPopupMenus(keep=null){
  for(const menu of popupMenus)if(menu!==keep)menu.open=false;
}
document.addEventListener('pointerdown',e=>{
  dismissPopupMenus(popupMenus.find(menu=>menu.contains(e.target)));
},true);
document.addEventListener('focusin',e=>{
  dismissPopupMenus(popupMenus.find(menu=>menu.contains(e.target)));
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Escape')return;
  const menu=popupMenus.find(one=>one.open);
  if(!menu)return;
  dismissPopupMenus();menu.querySelector('summary').focus();e.preventDefault();
});
document.addEventListener('keydown',e=>{
  if(busy||machineBusy(machine.state)||$('operation-dialog').open||$('replace').open||e.defaultPrevented)return;
  const tag=e.target.tagName, typing=['INPUT','TEXTAREA','SELECT'].includes(tag)||e.target.isContentEditable;
  const cmd=e.ctrlKey||e.metaKey,key=e.key.toLowerCase();
  if(cmd&&key==='s'){e.preventDefault();actions.save();return;}
  if(typing)return;
  if(atBench()){if(cmd&&['z','y'].includes(key)){e.preventDefault();(key==='y'||e.shiftKey?actions.redo:actions.undo)();}else if(e.key==='Escape')pickBench(null);return;}
  if(e.code==='Space'&&(document.activeElement===stage||document.activeElement===document.body)){e.preventDefault();space=true;return;}
  if(!cmd&&canvasVectors.key(e)){e.preventDefault();return;}
  if(e.key==='Escape'){if(gesture)stopGesture(false);else if(!selection.size&&scopePath.length)closeGroup();else setSelection([]);return;}
  if(!cmd&&!e.altKey&&document.activeElement===stage){const tool={r:'rect',o:'ellipse',l:'line',t:'text',p:'vector'}[key];if(tool){e.preventDefault();insert(tool);return;}}
  if(!cmd&&!e.altKey&&key==='f'&&document.activeElement===stage){e.preventDefault();(selection.size?fitSelected:zoomFit)();return;}
  if(cmd){
    if((key==='v'&&!artworkClipboard)||(['c','x'].includes(key)&&!editable().length))return;
    const map={c:actions.copy,x:actions.cut,v:actions.paste,a:()=>setSelection(designScope().items.filter(n=>!n.hidden&&!n.locked).map(n=>n.id)),d:actions.duplicate,z:e.shiftKey?actions.redo:actions.undo,y:actions.redo,o:actions.import,g:e.shiftKey?actions.ungroup:actions.group};
    if(map[key]){e.preventDefault();map[key]();}return;
  }
  if(key==='delete'||key==='backspace'){e.preventDefault();actions.delete();return;}
  if(['arrowup','arrowdown','arrowleft','arrowright'].includes(key)&&document.activeElement===stage){
    if(!editable().length)return;
    e.preventDefault();const step=e.shiftKey?10:1;
    applySelection((d,ids)=>{
      const b=artboardSelectionBounds(d.items,ids,d.matrix),axis=key==='arrowleft'||key==='arrowright'?'x':'y';
      const value=(axis==='x'?b.left:b.top)+(['arrowleft','arrowup'].includes(key)?-step:step);
      moveSelectionToArtboard(d.items,ids,d.matrix,axis,value);
    });
  }
});
document.addEventListener('keyup',e=>{if(e.code==='Space')space=false;});
window.addEventListener('blur',()=>{space=false;if(gesture)stopGesture(false);});
window.addEventListener('pagehide',()=>{
  try{localStorage.setItem(STORE,JSON.stringify({version:1,doc:store.doc}));}catch{}
});
const canvasVectors=createCanvasVectors({$,stage,artwork,svg,coords,refresh,draw,focusCanvas,status,getSingle:single,
  choose:id=>setSelection([id]),
  penCoords:editCoords,penMatrix:()=>designScope().matrix,
  add(shape,closed){
    const n=defaultNode('svg',{name:closed?'Vector shape':'Vector path',...shape,appearance:closed?'both':'outline',mode:'ignore',rx:0});
    commit(doc=>{designScope(doc).items.push(n);selection=new Set([n.id]);},'Added vector');
  },
  change(id,mutate){commit(doc=>mutate(designRow(id,doc.items).n),'Updated vector points');}
});
function leaveCanvasPreview(){
  if(viewPlan){clearJob();$('job-arm').checked=false;}
}
function openVector(layer,target){
  if(busy||layer?.locked)return;
  leaveCanvasPreview();
  if(innerWidth<=720)setMobileTools(false);
  try{canvasVectors.edit(layer,target);}catch(error){status(messageFor(error));}
}
function outlinedTextSource(n){
  const d=textOutline(n);
  if(!d)throw Error('This text cannot be outlined. Use supported characters or import an outlined SVG.');
  const fill=n.appearance==='outline'?'none':n.fill;
  const stroke=n.appearance==='fill'?'none':n.stroke;
  const root=svg('svg',{xmlns:svgNS,width:n.w,height:n.h,viewBox:[-n.w/2,-n.h/2,n.w,n.h].join(' ')});
  root.append(svg('path',{d,fill,stroke,'stroke-width':n.strokeWidth??.7}));
  const bytes=new TextEncoder().encode(new XMLSerializer().serializeToString(root));
  let chars='';for(let i=0;i<bytes.length;i+=8192)chars+=String.fromCharCode(...bytes.subarray(i,i+8192));
  return 'data:image/svg+xml;base64,'+btoa(chars);
}
$('vector-open').addEventListener('click',()=>{
  const n=single();if(!n||n.locked)return;
  if(n.type==='svg')openVector(n);
  else if(n.type==='text'){
    try{const src=outlinedTextSource(n);commit(d=>{const el=designRow(n.id,d.items).n;el.type='svg';el.src=src;delete el.text;delete el.font;delete el.textOperations;},'Converted text to editable outlines. Undo to restore live text.');}
    catch(e){status(messageFor(e));}
  }
});
stage.addEventListener('dblclick',e=>{
  const target=artwork.contains(e.target)?e.target:document.elementsFromPoint(e.clientX,e.clientY).find(el=>artwork.contains(el)&&el.closest('[data-id]'));
  const id=scopeHit(target),n=designScope().items.find(item=>item.id===id);
  if(n?.type==='group'&&!n.locked&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey){openGroup(n);return;}
  if(n?.type==='svg')openVector(n,target);
  else if(n?.type==='text'&&!n.locked){setSelection([n.id]);if(innerWidth<=720)setMobileTools(true);$('text-prop').focus();}
});
for(const [id,key,divisor] of [['corner-radius','rx',1],['corner-smoothing','cornerSmoothing',100]]){
  $(id).addEventListener('change',()=>{
    const n=single(),f=$(id),v=f.valueAsNumber/divisor;
    if(!n||n.locked||!['rect','rectangle','svg'].includes(n.type))return;
    if(!f.checkValidity()||!Number.isFinite(v)){f.value=key==='rx'?n.rx??2:(n.cornerSmoothing??0)*100;return;}
    try{commit(d=>{
      const target=designRow(n.id,d.items).n;target[key]=v;
      if(target.type==='svg'){
        target.vectorBase??=target.src;
        target.src=roundVectorSource(target.vectorBase,target.rx??0,target.cornerSmoothing??0,target.w,target.h,target.cornerRadii);
      }
    },'Updated corners');}catch(error){status(messageFor(error));}
  });
}
const machineBusy=s=>['connecting','starting','running','finishing','stopping'].includes(s.status);
const machine=createMachine({onState:updateMachine,...(DEMO?{serial:null}:{})});
if(DEMO){
  $('mode-label').hidden=false;

}
const jobFields={feed:'job-feed',power:'job-power',spacing:'job-spacing',passes:'job-passes'};
const confirmedPower=new Set();
const PROFILE_KEY='vec2laser.operation-profiles.v1';
const profileRanges={feed:[1,10000],power:[1,100],spacing:[.05,5],passes:[1,8]};
const validProfileField=(key,value)=>Number.isFinite(value)&&value>=profileRanges[key][0]&&value<=profileRanges[key][1]&&
  (key!=='passes'||Number.isInteger(value));
let appProfiles={};
try{
  const saved=JSON.parse(localStorage.getItem(PROFILE_KEY)||'{}');
  for(const mode of ['engrave','mark','score','cut']){
    const fields=Object.entries(saved?.[mode]??{}).filter(([key,value])=>Object.hasOwn(profileRanges,key)&&validProfileField(key,value));
    if(fields.length)appProfiles[mode]=Object.fromEntries(fields);
  }
}catch{}
const profileFor=mode=>({feed:600,power:20,spacing:.35,passes:1,...appProfiles[mode]});
let editingOperation='engrave';
const jobSettings=Object.values(jobFields);
function showOperation(mode){
  editingOperation=mode;
  $('job-spacing-row').hidden=mode!=='engrave';$('job-spacing').disabled=mode!=='engrave';
  const profile=profileFor(mode);
  for(const [key,id] of Object.entries(jobFields))$(id).value=profile[key];
}
function activeOperations(){
  const modes=new Set();
  const visit=n=>{
    if(n.hidden||n.opacity===0||n.mode==='guide'||n.mode==='ignore'&&!n.textOperations)return;
    if(n.type==='group')maskContent(n).forEach(visit);
    else if(n.type==='text'&&n.textOperations){
      for(const g of textGlyphs(n)??[])for(const {mode} of glyphJob(n,g))if(['engrave','mark','score','cut'].includes(mode))modes.add(mode);
    }else if(['engrave','mark','score','cut'].includes(n.mode))modes.add(n.mode);
  };
  store.doc.items.forEach(visit);return [...modes];
}
function missingLaserSetting(){
  for(const mode of activeOperations()){
    const settings=profileFor(mode);
    if(!confirmedPower.has(mode))return {mode,id:jobFields.power};
    for(const key of Object.keys(profileRanges)){
      if(key==='spacing'&&mode!=='engrave')continue;
      if(!validProfileField(key,settings[key]))
        return {mode,id:jobFields[key]};
    }
  }
  return null;
}
let planRevision=0,planning=false;
function clearJob(){
  viewPlan=null;$('job-overlay').replaceChildren();artwork.removeAttribute('opacity');
}
function readPlanSettings(){
  const maxS=machine.state.settings?.maxPower??1000;
  const operations=Object.fromEntries(activeOperations().map(mode=>{
    const settings=profileFor(mode);
    return [mode,{...settings,power:Math.max(1,Math.round(settings.power*maxS/100))}];
  }));
  return {operations,origin:'bottom-left',maxS,maxFeed:Math.max(1,...Object.values(operations).map(o=>o.feed))};
}
function paintPaths(target,plan,doc){
  const groups=new Map();
  for(const path of plan.paths){
    const raster=path.mode==='engrave', bucket=raster?Math.round(path.power/Math.max(1,(plan.options.operations?.engrave?.power??200))*15):0;
    const key=path.mode+' '+bucket;
    if(!groups.has(key))groups.set(key,{commands:[],raster,bucket,mode:path.mode});
    const {commands}=groups.get(key);
    for(const [i,p] of path.points.entries())commands.push((i?'L':'M')+p.x+' '+(doc.height-p.y));
  }
  for(const g of groups.values())target.append(svg('path',{d:g.commands.join(' '),fill:'none',
    stroke:categoryColor[g.mode],
    'stroke-opacity':g.raster?Math.max(.09,g.bucket/15):.95,
    'stroke-width':g.raster?(plan.options.operations?.engrave?.spacing??.35)*.94:1.55,...(g.raster?{}:{'vector-effect':'non-scaling-stroke'}),'data-preview-kind':g.raster?'raster':'vector','stroke-linecap':'round','stroke-linejoin':'round'}));
}
function runBlock(){
  const s=machine.state;
  if(s.transport!=='serial')return 'Connect your machine.';
  if(!['ready','complete'].includes(s.status))return 'Wait for the connected machine to be ready.';
  if(!viewPlan||viewPlan.doc!==store.doc||previewArtwork)return 'Preview the current job before starting.';
  if(missingLaserSetting())return 'Verify output in Operation settings before starting.';
  if(!$('job-arm').checked)return 'Confirm the physical setup before starting.';
  return '';
}
async function runPrepared(){
  if(!atBench()||busy||runBlock())return;
  const {doc,options,gcode,maxFeed}=viewPlan;
  await machine.run(gcode,{maxPower:options.maxS,maxFeed:maxFeed??options.maxFeed,width:doc.width,height:doc.height});
}
function updateNextAction(running){
  const block=runBlock(), b=$('bench-next-action');
  $('bench-next-note').textContent=running?'Job in progress.':block||'Ready to start. Stay at the machine.';
  b.textContent=running?'Job in progress…':'Start job';
  b.disabled=running||busy;
  b.setAttribute('aria-disabled',String(!!block||b.disabled));
  $('job-trace-outline').disabled=running||busy||!store.doc.items.some(n=>!n.hidden&&n.opacity!==0);
  $('bench-frame').disabled=running||busy||!store.doc.items.some(n=>!n.hidden);
  $('bench-run-row').hidden=!machine.state.transport;
}
$('bench-next-action').addEventListener('click',async()=>{
  if($('bench-next-action').disabled)return;
  const block=runBlock();if(block){if(block.startsWith('Verify output')){const missing=missingLaserSetting();if(missing)openOperation(missing.mode,missing.id);}status(block);return;}
  try{await runPrepared();}catch(e){status(messageFor(e));}
  finally{updateJob();}
});
$('job-trace-outline').onclick=async()=>{
  if(busy||machineBusy(machine.state))return;
  const state=machine.state;
  if(state.transport!=='serial'||!['ready','complete'].includes(state.status)){
    status('Connect your machine to trace the outline.');return;
  }
  const doc=store.doc;
  if(!confirm('Trace the exterior with the laser off? Verify work zero, clear the motion area and stay by the machine.'))return;
  let rings;
  try{
    busy=true;updateJob();
    rings=await traceArtworkExterior(doc.items);
  }catch(error){status(messageFor(error));return;}
  finally{busy=false;updateJob();}
  if(doc!==store.doc||!atBench())return;
  try{
    showFrame=true;renderJobPreview();
    const settings=machine.state.settings;
    const maxFeed=Math.min(settings?.maxFeedX??600,settings?.maxFeedY??600,600);
    await machine.traceOutline(rings,{maxPower:settings?.maxPower,maxFeed,width:doc.width,height:doc.height});
    status('Outline traced with the laser off.');
  }catch(error){status(messageFor(error));}
  finally{updateJob();}
};
function updateJob(){
  const s=machine.state, running=machineBusy(s);
  updateNextAction(running);
  updateBenchControls(running);
  syncPlacement();
  $('job-show-canvas').disabled=running||busy;
  $('job-show-preview').disabled=running||busy||!store.doc.items.length;
  $('job-show-preview').textContent=planning?'Preparing…':'Preview';
  $('job-show-preview').setAttribute('aria-busy',String(planning));
  $('job-show-canvas').setAttribute('aria-pressed',String(!viewPlan||previewArtwork));
  $('job-show-preview').setAttribute('aria-pressed',String(!!viewPlan&&!previewArtwork));
  for(const button of $('bench-layers').querySelectorAll('button'))
    button.disabled=running||busy||button.dataset.edge==='true'||(!!viewPlan&&!previewArtwork);
  for(const field of $('bench-layers').querySelectorAll('select'))field.disabled=running||busy||field.dataset.locked==='true';
  $('open-studio').disabled=running||busy;
  for(const button of $('workbench').querySelectorAll('[data-action]:not(#open-studio)'))button.disabled=running||busy;
  const serial=s.transport==='serial';
  $('job-arm-row').hidden=!serial;
  $('adopt-travel').disabled=running;
  $('job-connect').hidden=!!s.transport;
  $('bench-device-badge').textContent=s.transport==='serial'?'Connected':'Disconnected';
  $('job-connect').disabled=running||busy;
  $('job-disconnect').hidden=!s.transport||DEMO;

  $('job-disconnect').disabled=!s.transport||running;
  $('job-cancel').disabled=!['starting','running','finishing'].includes(s.status);
  $('job-cancel').hidden=$('job-cancel').disabled;
  for(const k of [...jobSettings,'job-arm'])$(k).disabled=running||k==='job-spacing'&&editingOperation!=='engrave';

}
let lastMachineStatus,lastMachineProgress=0,lastProfile=null;
const travelFitsBoard=p=>p&&[p.travelX,p.travelY].every(value=>Number.isFinite(value)&&value>=10&&value<=2000);
function paintProfile(p){
  if(p===lastProfile)return;
  lastProfile=p;
  $('machine-profile').hidden=!p;
  $('adopt-travel').hidden=!travelFitsBoard(p);
  const number=v=>Number.isFinite(v)?new Intl.NumberFormat(undefined,{maximumFractionDigits:2}).format(v):'—';
  const flag=v=>v==null?'Not reported':v?'On':'Off';
  const rows=p?[
    ['Firmware',['GRBL '+(p.version??'1.1'),p.firmwareInfo].filter(Boolean).join(' · ')],
    ['Configured travel',p.travelX==null&&p.travelY==null?'Not reported':number(p.travelX)+' × '+number(p.travelY)+' mm'],
    ['X / Y max axis rates',p.maxFeedX==null&&p.maxFeedY==null?'Not reported':number(p.maxFeedX)+' / '+number(p.maxFeedY)+' mm/min'],
    ['Max output (S)',number(p.maxPower)],
    ['Homing / soft limits',flag(p.homingEnabled)+' / '+flag(p.softLimitsEnabled)]
  ]:[];
  $('machine-facts').replaceChildren(...rows.flatMap(([label,value])=>[html('dt',label),html('dd',value)]));
}
$('adopt-travel').addEventListener('click',()=>{
  const {status:state,transport,settings:p}=machine.state;
  if(DEMO||transport!=='serial'||!travelFitsBoard(p)||!['ready','complete'].includes(state)||busy)return;
  commit(doc=>{doc.width=p.travelX;doc.height=p.travelY;},'Artboard resized to reported travel; artwork unchanged');
  zoomFit();invalidateJob();
  $('job-notice').textContent='Artboard resized without moving artwork. Generate a fresh preview and verify physical clearance.';
});

function updateMachine(s){
  const now=performance.now();
  if(s.status==='running'&&lastMachineStatus===s.status&&now-lastMachineProgress<45)return;
  const stateChanged=lastMachineStatus!==s.status;
  lastMachineStatus=s.status;lastMachineProgress=now;
  const live=s.transport==='serial';
  paintProfile(live?s.settings:null);
  const wp=s.controller?.workPosition;
  if(live&&stateChanged&&s.status==='ready')$('bench-connection').open=true;
  $('job-machine-state').textContent=(s.message||'Disconnected')+(s.settings?' · S max '+s.settings.maxPower:'')+
    (wp?.length>=2?' · Work X '+wp[0].toFixed(2)+', Y '+wp[1].toFixed(2):'');
  $('job-progress').hidden=!(s.total>0);$('job-progress').value=s.total?s.sent/s.total:0;

  if(stateChanged||machineBusy(s))$('job-arm').checked=false;
  updateJob();
}
const layerModes=[['cut','Cut'],['mark','Engrave outline'],['engrave','Engrave fill'],['score','Surface line'],['ignore','Skip']];
for(const [mode,label] of layerModes){
  const row=html('div');row.className='operation-row';
  const action=html('button',label);action.type='button';action.dataset.category=mode;if(mode==='score')action.title='Mark a line without cutting through. Uses its own power and speed.';row.append(action);
  if(mode!=='ignore'){
    const edit=iconButton('edit','Edit '+label.toLowerCase()+' settings');
    edit.dataset.editOperation=mode;row.append(edit);
  }
  $('bench-categories').append(row);
}
function openOperation(mode,focus='job-feed'){
  if(busy||machineBusy(machine.state))return;
  showOperation(mode);
  $('operation-title').textContent=layerModes.find(([key])=>key===mode)[1]+' settings';
  $('operation-dialog').showModal();$(focus).focus();
}
for(const id of ['operation-close','operation-cancel'])$(id).onclick=()=>$('operation-dialog').close();
$('operation-form').onsubmit=e=>{
  e.preventDefault();
  if(busy||machineBusy(machine.state))return;
  const mode=editingOperation,profile={...profileFor(mode)};
  for(const [key,id] of Object.entries(jobFields)){
    const field=$(id);if(field.disabled)continue;
    if(!field.checkValidity()||!Number.isFinite(field.valueAsNumber))return;
    profile[key]=field.valueAsNumber;
  }
  const next={...appProfiles,[mode]:profile};
  try{localStorage.setItem(PROFILE_KEY,JSON.stringify(next));}
  catch{status('Could not save app settings. Browser storage is unavailable.');return;}
  appProfiles=next;
  confirmedPower.add(mode);
  $('operation-dialog').close();
  invalidateJob();
  status('Operation settings saved for this app.');
};
const categoryColor={mark:'#6d48bf',cut:'#d04454',engrave:'#236dc2',score:'#168565',ignore:'#777e85'};
const skipsGroup=n=>n.mode==='guide'||n.mode==='ignore';
const modeOf=n=>['guide','none','ignore'].includes(n?.mode)?'ignore':(n?.mode??'score');
const benchPicked=new Set();
let benchMode='objects',showFrame=false,benchZoom=1,benchPan={x:0,y:0},benchDrag=null,cachedBenchDoc=null,cachedBenchArtwork=null;
const benchStage=$('job-preview');
const benchTabs=['project','operations','machine'];
let benchTab='project';
function showBenchTab(key,focus=false){
  benchTab=key;
  for(const name of benchTabs){
    const button=$('tab-'+name), active=name===key;
    button.setAttribute('aria-selected',String(active));button.tabIndex=active?0:-1;
    $('panel-'+name).hidden=!active;
    if(active&&focus)button.focus();
  }
}
for(const [i,name] of benchTabs.entries()){
  const button=$('tab-'+name);
  button.onclick=()=>showBenchTab(name);
  button.onkeydown=e=>{
    const j=e.key==='Home'?0:e.key==='End'?2:e.key==='ArrowRight'?(i+1)%3:e.key==='ArrowLeft'?(i+2)%3:-1;
    if(j>=0){e.preventDefault();showBenchTab(benchTabs[j],true);}
  };
}

function benchEntries(items=store.doc.items,root=null,locked=false,disabledParent=null,parents=[]){
  return items.filter(n=>!n.hidden&&n.opacity!==0).flatMap(n=>{
    const row={n,root:root??n.id,locked:locked||!!n.locked,disabledParent,parents};
    if(n.children)return [row,...benchEntries(maskContent(n),row.root,row.locked,skipsGroup(n)?n.mode:disabledParent,[...parents,n.id])];
    if(n.type!=='text'||benchMode==='objects'||n.mode==='guide')return [row];
    const glyphs=textGlyphs(n);
    if(!glyphs?.length)return [row];
    return glyphs.flatMap(g=>{
      const parts=benchMode==='strokes'?glyphStrokes(g):[g];
      return parts.map((p,i)=>({...row,owner:n.id,key:p.key,n:{id:n.id+'#'+p.key,type:'text-part',name:n.name+' · '+g.char+(benchMode==='strokes'?' '+(i+1):''),mode:n.textOperations?.[p.key]??n.textOperations?.[g.key]??n.mode}}));
    });
  });
}
function selectedBench(){return benchEntries().filter(row=>benchPicked.has(row.n.id));}
function selectedLeaves(){
  return benchEntries().filter(x=>(benchPicked.has(x.n.id)||benchPicked.has(x.root)||x.parents.some(id=>benchPicked.has(id))||benchPicked.has(x.owner))&&!x.n.children&&!x.locked&&!['ignore','guide'].includes(x.disabledParent));
}

function pickBench(id,add=false){
  if(!add)benchPicked.clear();
  if(id&&benchTab==='project')showBenchTab('operations');
  if(id){if(add&&benchPicked.has(id))benchPicked.delete(id);else benchPicked.add(id);}
  refreshBenchLayers();paintBenchSelection();updateJob();
}
function updateBenchControls(running){
  const leaves=selectedLeaves(),blocked=running||busy||(viewPlan&&!previewArtwork);
  for(const button of $('bench-categories').querySelectorAll('[data-category]')){
    const mode=button.dataset.category;
    button.disabled=blocked||!leaves.length||['score','cut','mark'].includes(mode)&&leaves.some(({n})=>n.type==='text'&&!textOutline(n));
    button.setAttribute('aria-pressed',String(leaves.length>0&&leaves.every(({n})=>modeOf(n)===mode)));
  }
  for(const id of ['bench-groups','bench-elements','bench-split','bench-segments'])$(id).disabled=blocked;
  for(const button of $('bench-categories').querySelectorAll('[data-edit-operation]'))button.disabled=running||busy;
  for(const id of ['bench-width','bench-height'])$(id).disabled=running||busy;
}
function assignBench(mode){
  const leaves=selectedLeaves();if(!leaves.length)return;
  const byOwner=new Map();
  for(const row of leaves){const id=row.owner??row.n.id;if(!byOwner.has(id))byOwner.set(id,[]);byOwner.get(id).push(row);}
  commit(doc=>{
    function walk(items){
      for(const n of items){
        if(n.children){walk(n.children);continue;}
        const rows=byOwner.get(n.id);if(!rows)continue;
        if(!rows[0].key){n.mode=mode;delete n.textOperations;continue;}
        n.textOperations??={};
        for(const {key} of rows){
          if(key.split('.').length===2)for(const child of Object.keys(n.textOperations))if(child.startsWith(key+'.'))delete n.textOperations[child];
          const whole=key.split('.').slice(0,2).join('.');
          if(key!==whole&&!Object.keys(n.textOperations).some(k=>k.startsWith(whole+'.'))){
            // Switching a filled letter to individual strokes is explicit: keep the
            // other strokes skipped until the user assigns them.
            if((n.textOperations[whole]??n.mode)==='engrave')n.textOperations[whole]='ignore';
          }
          n.textOperations[key]=mode;
        }
      }
    }
    walk(doc.items);
  },'');
  updateJob();
}
$('bench-categories').addEventListener('click',e=>{const edit=e.target.closest('[data-edit-operation]');if(edit&&!edit.disabled){openOperation(edit.dataset.editOperation);return;}
  const b=e.target.closest('[data-category]');if(b&&!b.disabled)assignBench(b.dataset.category);});
function switchBenchMode(mode){
  if(benchMode===mode)return;
  benchMode=mode;benchPicked.clear();
  $('bench-groups').setAttribute('aria-pressed',String(mode==='objects'));
  $('bench-elements').setAttribute('aria-pressed',String(mode==='paths'));
  cachedBenchDoc=null;renderJobPreview();
  refreshBenchLayers();paintBenchSelection();updateJob();
}
$('bench-groups').onclick=()=>switchBenchMode('objects');
$('bench-elements').onclick=()=>switchBenchMode('paths');
function refreshBenchLayers(){
  const rows=benchEntries(), visible=new Set(rows.flatMap(({n,owner})=>owner?[n.id,owner]:[n.id]));
  for(const id of benchPicked)if(!visible.has(id))benchPicked.delete(id);
  $('bench-layers').hidden=!rows.length;
  $('bench-selected').textContent=benchPicked.size?benchPicked.size+' selected':'No selection';
  const [picked]=selectedBench(),one=benchPicked.size===1?picked:null;
  $('bench-split').hidden=!(one&&!picked.locked&&picked.n.type==='svg');
  $('bench-segments').hidden=$('bench-split').hidden||benchMode!=='paths';
  const list=$('bench-layers'),focused=list.contains(document.activeElement)?document.activeElement.dataset.layerFocus:null;
  const buckets={engraving:[],cut:[],skip:[]};
  function locate(items,disabled=false){
    for(const n of items){
      if(n.hidden||n.opacity===0)continue;
      if(n.children){locate(maskContent(n),disabled||skipsGroup(n));continue;}
      const modes=new Set(n.type==='text'&&n.textOperations?
        (textGlyphs(n)??[]).flatMap(g=>glyphJob(n,g).map(step=>step.mode)):[n.mode]);
      const cut=!disabled&&modes.has('cut');
      const engrave=!disabled&&[...modes].some(mode=>['engrave','mark','score'].includes(mode));
      if(engrave)buckets.engraving.push(n);
      if(cut)buckets.cut.push(n);
      if(!cut&&!engrave)buckets.skip.push(n);
    }
  }
  locate(store.doc.items);
  const elements=[];let jobPosition=0;
  for(const [band,label] of [['engraving','Engraving'],['cut','Cuts'],['skip','Skipped']]){
    const priority=new Map((store.doc.layerOrder?.[band]??[]).map((key,i)=>[key,i]));
    const layers=buckets[band].sort((a,b)=>(priority.get(a.id)??Infinity)-(priority.get(b.id)??Infinity)||0);
    if(!layers.length)continue;
    const heading=html('li',label);heading.className='bench-layer-heading';elements.push(heading);
    const order=layers.map(n=>n.id);
    const reorder=(from,to,after)=>{
      if(from===to||!order.includes(from)||!order.includes(to)||busy||machineBusy(machine.state)||viewPlan&&!previewArtwork)return;
      const next=order.filter(id=>id!==from);next.splice(next.indexOf(to)+(after?1:0),0,from);
      if(next.every((id,i)=>id===order[i]))return;
      commit(d=>{(d.layerOrder??={})[band]=next;},'Reordered '+label.toLowerCase());
    };
    for(const [index,n] of layers.entries()){
      const row=html('li'),b=html('button',n.name);
      row.dataset.band=band;row.dataset.layerId=n.id;
      b.type='button';b.dataset.layerPick=n.id;b.dataset.layerFocus=band+n.id;b.title=n.name;
      b.setAttribute('aria-pressed',String(benchPicked.has(n.id)||rows.some(r=>(r.owner===n.id&&benchPicked.has(r.n.id))||(r.n.id===n.id&&r.parents.some(id=>benchPicked.has(id))))));
      if(band!=='skip'&&layers.length>1){
        const grip=iconButton('grip','Reorder '+n.name+' (Up or Down)');
        grip.className='bench-layer-grip';grip.dataset.layerFocus=band+n.id+':grip';
        grip.onkeydown=e=>{
          const delta=e.key==='ArrowUp'?-1:e.key==='ArrowDown'?1:0;
          if(delta&&order[index+delta]){e.preventDefault();reorder(n.id,order[index+delta],delta>0);}
        };
        grip.onpointerdown=e=>{
          if(grip.disabled||!e.isPrimary||e.button!==0)return;
          grip.setPointerCapture(e.pointerId);
          let target=null,after=false;
          grip.onpointermove=move=>{
            target?.classList.remove('insert-before','insert-after');
            const over=document.elementFromPoint(move.clientX,move.clientY)?.closest('li[data-layer-id]');
            target=over?.dataset.band===band&&over!==row?over:null;
            if(target){const rect=target.getBoundingClientRect();after=move.clientY>rect.top+rect.height/2;target.classList.add(after?'insert-after':'insert-before');}
          };
          const end=commitMove=>{
            target?.classList.remove('insert-before','insert-after');
            grip.onpointermove=grip.onpointerup=grip.onpointercancel=grip.onlostpointercapture=null;
            if(commitMove&&target)reorder(n.id,target.dataset.layerId,after);
          };
          grip.onpointerup=()=>end(true);
          grip.onpointercancel=grip.onlostpointercapture=()=>end(false);
        };
        row.append(grip);
      }else row.append(html('span'));
      const number=html('span',band==='skip'?'':String(++jobPosition));
      number.className='bench-layer-number';if(band!=='skip')number.setAttribute('aria-label','Job position '+jobPosition);
      row.append(number,b);elements.push(row);
      if(benchMode!=='objects')for(const {n:g} of rows.filter(r=>r.owner===n.id&&
        (band==='cut'?r.n.mode==='cut':band==='engraving'?['engrave','mark','score'].includes(r.n.mode):modeOf(r.n)==='ignore'))){
        const sub=html('li'),pick=html('button',g.name);sub.className='bench-letter';
        pick.type='button';pick.dataset.layerPick=g.id;pick.dataset.layerFocus=band+g.id;
        pick.setAttribute('aria-pressed',String(benchPicked.has(g.id)));sub.append(pick);elements.push(sub);
      }
    }
  }
  list.replaceChildren(...elements);
  if(focused)Array.from(list.querySelectorAll('button')).find(b=>b.dataset.layerFocus===focused)?.focus({preventScroll:true});
}
$('bench-layers').addEventListener('click',e=>{
  if(busy||machineBusy(machine.state)||viewPlan&&!previewArtwork)return;
  const b=e.target.closest('button[data-layer-pick]');if(b)pickBench(b.dataset.layerPick,addsToSelection(e));
});
function splitBench(segments){
  const [row]=selectedBench();
  if(benchPicked.size!==1||!row||row.locked||row.n.type!=='svg'||machineBusy(machine.state)||busy)return;
  if(segments&&!confirm('Separate outline segments? Filled areas, including letter counters, become independent strokes. You can undo this.'))return;
  try{
    const pieces=(segments?splitPathSegments:splitVectorSource)(row.n.src),id=row.n.id,ids=[];
    commit(doc=>{
      const visit=items=>{
        const i=items.findIndex(n=>n.id===id);
        if(i>=0){const layer=items[i];items.splice(i,1,...pieces.map(part=>{
          const item={...layer,id:uid(),name:part.name,src:part.src,mode:'ignore'};ids.push(item.id);return item;
        }));return true;}
        return items.some(n=>n.children&&visit(n.children));
      };
      visit(doc.items);
      benchPicked.clear();
    },segments?'Separated into skipped strokes. Assign an operation before use.':'Separated SVG elements as skipped paths. Choose what each path should do.');
    if(ids.length)pickBench(ids[0]);
  }catch(e){status(messageFor(e));}
}
$('bench-split').onclick=()=>splitBench(false);
$('bench-segments').onclick=()=>splitBench(true);
function benchPaint(n,root=n.id,skip=false){
  if(n.hidden||n.opacity===0)return null;
  const mode=skip?'ignore':modeOf(n);
  if(n.children){
    const g=svg('g',{'data-bench-group':n.id,transform:'matrix('+nodeMatrix(n).join(' ')+')'});
    if(n.opacity!==undefined)set(g,'opacity',n.opacity);
    const contents=renderDesignClip(g,n,svg);
    maskContent(n).forEach(c=>{const item=benchPaint(c,root,skip||skipsGroup(n));if(item)contents.append(item);});
    return g;
  }
  if(n.type==='text'&&(benchMode!=='objects'||n.textOperations)&&textGlyphs(n)?.length){
    const g=svg('g',{transform:'matrix('+nodeMatrix(n).join(' ')+')'});
    for(const letter of textGlyphs(n)){
      const paths=benchMode==='strokes'?glyphStrokes(letter):benchMode==='objects'&&n.textOperations?glyphJob(n,letter):[letter];
      for(const part of paths){
        const assigned=skip?'ignore':(part.mode??n.textOperations?.[part.key]??n.textOperations?.[letter.key]??mode);
        const child=svg('g',{'data-pick':benchMode==='objects'?n.id:n.id+'#'+part.key,'data-root':root});
        child.append(svg('path',{d:part.d,stroke:categoryColor[assigned]??categoryColor.ignore,fill:assigned==='engrave'&&benchMode!=='strokes'&&n.appearance!=='outline'?n.fill:'none','stroke-width':1.55,'vector-effect':'non-scaling-stroke','stroke-dasharray':assigned==='ignore'?'2 3':'none'}));
        addPickMargins(child);g.append(child);
      }
    }return g;
  }
  const g=paintNode(n,false,n.type==='svg');
  if(!g)return null;
  g.dataset.pick=n.id;g.dataset.root=root;
  if(mode!=='engrave')for(const el of g.querySelectorAll('g,svg'))el.setAttribute('fill','none');
  const paths=Array.from(g.querySelectorAll(shapeSelector)).filter(el=>!el.closest('defs,clipPath,mask,marker,symbol,pattern'));
  for(const el of paths){
    // Leave original engraving artwork visible under a colored outline so holes and fills remain legible.
    el.setAttribute('stroke',categoryColor[mode]);el.setAttribute('stroke-width',1.55);
    el.setAttribute('vector-effect','non-scaling-stroke');
    if(mode!=='engrave')el.setAttribute('fill','none');
    if(mode==='ignore')el.setAttribute('stroke-dasharray','2 3');
    if(el.localName==='line'||el.getAttribute('fill')==='none')el.setAttribute('pointer-events','visibleStroke');
  }
  for(const el of g.querySelectorAll('text')){el.setAttribute('fill',categoryColor[mode]);if(mode==='ignore')el.setAttribute('opacity','.45');}
  addPickMargins(g);
  if(n.type==='image'&&['cut','mark','score'].includes(mode)){
    loadImageAlphaContours(n.src).then(({width,height,rings})=>{
      const d=outlinePath(rings,q=>({x:(q.x/width-.5)*n.w,y:(q.y/height-.5)*n.h}));
      if(d)g.append(svg('path',{d,'data-image-contours':mode,fill:'none',stroke:categoryColor[mode],
        'stroke-width':1.55,'vector-effect':'non-scaling-stroke','stroke-linejoin':'round','pointer-events':'none'}));
    }).catch(()=>{/* Original image still renders; preparation reports a decode error. */});
  }
  return g;
}
function paintBenchSelection(){
  if(!cachedBenchArtwork)return;
  for(const el of cachedBenchArtwork.querySelectorAll('[data-pick]'))
    el.classList.toggle('bench-picked',benchPicked.has(el.dataset.pick)||benchPicked.has(el.dataset.pick.split('#')[0])||
      [...groupParents(el)].some(id=>benchPicked.has(id)));
}
function* groupParents(el){
  for(let parent=el.parentElement;parent&&parent!==cachedBenchArtwork;parent=parent.parentElement)
    if(parent.dataset.benchGroup)yield parent.dataset.benchGroup;
}
function updateBenchView(){
  const d=store.doc,r=benchStage.getBoundingClientRect();if(!r.width||!r.height)return;
  const rail=innerWidth>720?$('workbench').querySelector('.job-form').offsetWidth+32:0;
  set(benchStage,'viewBox',canvasViewBox(r.width,r.height,d.width,d.height,rail,benchZoom,benchPan.x,benchPan.y).join(' '));
}
new ResizeObserver(updateBenchView).observe(benchStage);
function benchPoint(e){
  const m=benchStage.getScreenCTM();return m?new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse()):null;
}
benchStage.addEventListener('wheel',e=>{
  e.preventDefault();const before=benchPoint(e);
  benchZoom=clamp(benchZoom*Math.exp(-clamp(e.deltaY,-150,150)/650),.5,4);updateBenchView();
  const after=benchPoint(e);
  if(before&&after){benchPan.x+=before.x-after.x;benchPan.y+=before.y-after.y;updateBenchView();}
},{passive:false});
$('bench-fit').onclick=()=>{benchZoom=1;benchPan={x:0,y:0};updateBenchView();};
let benchSpace=false,benchClickSuppressed=false;
document.addEventListener('keydown',e=>{
  if(atBench()&&e.code==='Space'&&(document.activeElement===benchStage||document.activeElement===document.body)){
    e.preventDefault();benchSpace=true;benchStage.classList.add('bench-space');
  }
});
function releaseSpace(){benchSpace=false;benchStage.classList.remove('bench-space');}
document.addEventListener('keyup',e=>{if(e.code==='Space')releaseSpace();});
function placementBounds(doc=store.doc){
  return artboardSelectionBounds(doc.items,doc.items.filter(n=>!n.hidden&&n.opacity!==0).map(n=>n.id));
}
function syncPlacement(dx=0,dy=0,b=placementBounds()){
  for(const [id,value] of [['bench-x',b?b.left+dx:null],['bench-y',b?b.top+dy:null]]){
    setField(id,value===null?'':Number(value.toFixed(3)));
    $(id).disabled=!b||busy||machineBusy(machine.state)||!!viewPlan&&!previewArtwork;
  }
}
function moveWholeArtwork(dx,dy){
  if(!Number.isFinite(dx)||!Number.isFinite(dy)||Math.hypot(dx,dy)<1e-8)return;
  commit(doc=>{for(const n of doc.items){n.x+=dx;n.y+=dy;}},'Moved the entire design');
}
function finishBenchDrag(accept=false){
  const g=benchDrag;if(!g)return;
  benchDrag=null;benchClickSuppressed=g.moving||g.forced;
  benchStage.classList.remove('bench-dragging','bench-moving-design');
  if(benchStage.hasPointerCapture(g.id))benchStage.releasePointerCapture(g.id);
  if(g.kind!=='artwork'||!g.moving)return;
  cachedBenchArtwork?.removeAttribute('transform');
  $('visible-outline')?.removeAttribute('transform');
  try{if(accept&&g.doc===store.doc&&!busy&&!machineBusy(machine.state))moveWholeArtwork(g.dx,g.dy);}
  catch(error){status(messageFor(error));}
  syncPlacement();
}
window.addEventListener('blur',()=>{releaseSpace();finishBenchDrag();});
benchStage.addEventListener('pointerdown',e=>{
  if(![0,1].includes(e.button)||!e.isPrimary||benchDrag)return;
  benchClickSuppressed=false;
  const forced=e.button===1||e.altKey||benchSpace;
  const hit=e.target.closest('[data-pick]');
  const kind=!forced&&hit?'artwork':'pan';
  if(kind==='artwork'&&(addsToSelection(e)||busy||machineBusy(machine.state)||viewPlan&&!previewArtwork))return;
  const inverse=benchStage.getScreenCTM()?.inverse();if(!inverse)return;
  benchStage.focus({preventScroll:true});
  benchDrag={id:e.pointerId,x:e.clientX,y:e.clientY,view:{...benchPan},inverse,forced,kind,moving:false,doc:store.doc,bounds:kind==='artwork'?placementBounds():null,dx:0,dy:0};
  if(forced)e.preventDefault();
});
benchStage.addEventListener('pointermove',e=>{
  const g=benchDrag;if(g?.id!==e.pointerId)return;
  const dx=e.clientX-g.x,dy=e.clientY-g.y;
  if(!g.moving&&Math.hypot(dx,dy)<4)return;
  if(!g.moving){
    benchStage.setPointerCapture(e.pointerId);g.moving=true;
    benchStage.classList.add(g.kind==='artwork'?'bench-moving-design':'bench-dragging');
  }
  g.dx=g.inverse.a*dx+g.inverse.c*dy;g.dy=g.inverse.b*dx+g.inverse.d*dy;
  if(g.kind==='pan'){
    benchPan={x:g.view.x-g.dx,y:g.view.y-g.dy};updateBenchView();return;
  }
  const transform=`translate(${g.dx} ${g.dy})`;
  cachedBenchArtwork?.setAttribute('transform',transform);
  $('visible-outline')?.setAttribute('transform',transform);
  syncPlacement(g.dx,g.dy,g.bounds);
});
for(const evt of ['pointerup','pointercancel','lostpointercapture'])benchStage.addEventListener(evt,e=>{
  if(benchDrag?.id===e.pointerId)finishBenchDrag(evt==='pointerup');
});
benchStage.addEventListener('pointerleave',()=>{if(benchDrag&&!benchDrag.moving)finishBenchDrag();});
benchStage.addEventListener('click',e=>{
  if(benchClickSuppressed||e.altKey||busy||machineBusy(machine.state)||viewPlan&&!previewArtwork)return;
  const hit=e.target.closest('[data-pick]');
  pickBench(hit?.dataset[benchMode==='objects'?'root':'pick'],addsToSelection(e));
});
benchStage.addEventListener('keydown',e=>{if(e.key==='Escape'){if(benchDrag)finishBenchDrag();else pickBench(null);}});
$('bench-frame').onclick=()=>{showFrame=!showFrame;renderJobPreview();};
for(const [id,k] of [['bench-width','width'],['bench-height','height']])
  $(id).onchange=()=>{const f=$(id);if(!f.checkValidity()||!Number.isFinite(f.valueAsNumber)){f.value=store.doc[k];return;}
    commit(d=>{d[k]=f.valueAsNumber;},'Updated project work area');};
for(const [id,axis] of [['bench-x','x'],['bench-y','y']]){
  $(id).onchange=()=>{
    const field=$(id),b=placementBounds(),value=field.valueAsNumber;
    if(!b||!Number.isFinite(value)||!field.checkValidity()){field.blur();syncPlacement();return;}
    try{moveWholeArtwork(axis==='x'?value-b.left:0,axis==='y'?value-b.top:0);}
    catch(error){status(messageFor(error));field.blur();syncPlacement();}
  };
}
function refreshBench(){
  const {name,width,height,items}=store.doc;
  $('bench-project-name').textContent=name;
  $('bench-project-meta').textContent=width+' × '+height+' mm · '+items.length+(items.length===1?' object':' objects');
  setField('bench-width',width);setField('bench-height',height);
  $('workbench-empty').hidden=items.length>0;
  $('workbench').classList.toggle('has-artwork',items.length>0);
  refreshBenchLayers();
  renderJobPreview();
}
function outlinePath(rings,project=q=>q){
  const n=v=>Number(v.toFixed(3));
  return rings.map(ring=>ring.slice(0,-1).map((vertex,index)=>{
    const q=project(vertex);return (index?'L':'M')+n(q.x)+' '+n(q.y);
  }).join(' ')+'Z').join(' ');
}
function simplifyExterior(ring,tolerance){
  const keep=new Uint8Array(ring.length);keep[0]=keep[ring.length-1]=1;
  const stack=[[0,ring.length-1]];
  while(stack.length){
    const [start,end]=stack.pop(),a=ring[start],b=ring[end];
    const dx=b.x-a.x,dy=b.y-a.y,len=dx*dx+dy*dy;
    let far=tolerance*tolerance,chosen=0;
    for(let i=start+1;i<end;i++){
      const p=ring[i],t=len?clamp(((p.x-a.x)*dx+(p.y-a.y)*dy)/len,0,1):0;
      const distance=(p.x-a.x-dx*t)**2+(p.y-a.y-dy*t)**2;
      if(distance>far){far=distance;chosen=i;}
    }
    if(chosen){keep[chosen]=1;stack.push([start,chosen],[chosen,end]);}
  }
  const simplified=ring.filter((_,i)=>keep[i]);
  return simplified.length>=4?simplified:ring;
}
function roundExterior(ring,radius){
  const vertices=ring.slice(0,-1),rounded=[];
  function toward(a,b,distance){
    const len=Math.hypot(b.x-a.x,b.y-a.y),t=len?Math.min(.33,distance/len):0;
    return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
  }
  for(const [i,p] of vertices.entries()){
    const a=toward(p,vertices[(i+vertices.length-1)%vertices.length],radius);
    const b=toward(p,vertices[(i+1)%vertices.length],radius);
    const segments=Math.max(2,Math.min(4,Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/.22)));
    for(let j=0;j<=segments;j++){
      const t=j/segments,u=1-t;
      rounded.push({x:u*u*a.x+2*t*u*p.x+t*t*b.x,y:u*u*a.y+2*t*u*p.y+t*t*b.y});
    }
  }
  rounded.push(rounded[0]);
  return rounded;
}
const outlineModes=new Set(['engrave','mark','score','cut']);
function paintOutlineNode(node){
  if(node.hidden||node.opacity===0||node.mode==='guide')return null;
  if(node.children){
    if(node.mode==='ignore')return null;
    const children=maskContent(node).map(paintOutlineNode).filter(Boolean);
    if(!children.length)return null;
    const layer=svg('g',{transform:'matrix('+nodeMatrix(node).join(' ')+')',opacity:node.opacity??1});
    renderDesignClip(layer,node,svg).append(...children);return layer;
  }
  if(node.type==='text'&&node.textOperations){
    const steps=(textGlyphs(node)??[]).flatMap(g=>glyphJob(node,g)).filter(step=>outlineModes.has(step.mode));
    if(!steps.length)return null;
    const layer=svg('g',{transform:'matrix('+nodeMatrix(node).join(' ')+')',opacity:node.opacity??1});
    for(const step of steps){
      const fill=step.mode==='engrave'&&node.appearance!=='outline';
      layer.append(svg('path',{d:step.d,fill:fill?'black':'none',
        stroke:fill&&node.appearance!=='both'?'none':'black','stroke-width':Math.max(.15,node.strokeWidth??.7)}));
    }
    return layer;
  }
  return outlineModes.has(node.mode)?paintNode(node):null;
}
const exteriorCache=new WeakMap();
function traceArtworkExterior(nodes){
  if(exteriorCache.has(nodes))return exteriorCache.get(nodes);
  const promise=(async()=>{
    // Measure against original rendered artwork, not the operation-color
    // decoration or the preview strokes currently visible in the workbench.
    const scenery=svg('svg',{width:1,height:1,'aria-hidden':'true','pointer-events':'none',opacity:0});
    const group=svg('g');scenery.append(group);
    group.append(...nodes.map(paintOutlineNode).filter(Boolean));
    const nested=[...group.querySelectorAll('image')];
    await Promise.all(nested.map(el=>{
      const img=new Image();
      img.src=el.getAttribute('href');
      return img.decode();
    }));
    document.body.append(scenery);
    let box;
    try{box=group.getBBox();}finally{scenery.remove();}
    if(!(box.width||box.height))return [];
    const span=Math.max(box.width,box.height);
    const pad=Math.min(4,Math.max(.8,span*.013));
    const margin=Math.max(4,pad*4);
    // Dilate first to leave clearance and join nearby details, then soften
    // corners before tracing only the outside of the resulting silhouette.
    const defs=svg('defs'), filter=svg('filter',{
      id:'rough-exterior-filter',filterUnits:'userSpaceOnUse',
      x:box.x-margin,y:box.y-margin,width:box.width+2*margin,height:box.height+2*margin,
      'color-interpolation-filters':'sRGB'
    });
    filter.append(svg('feMorphology',{in:'SourceAlpha',operator:'dilate',radius:pad*1.14}),
      svg('feGaussianBlur',{stdDeviation:pad*.72}));
    defs.append(filter);
    const x=box.x-margin,y=box.y-margin,w=box.width+2*margin,h=box.height+2*margin;
    const resolution=Math.min(8,1024/Math.max(w,h));
    const width=Math.max(1,Math.ceil(w*resolution)),height=Math.max(1,Math.ceil(h*resolution));
    const imageRoot=svg('svg',{width,height,viewBox:`${x} ${y} ${w} ${h}`,preserveAspectRatio:'none'});
    group.setAttribute('filter','url(#rough-exterior-filter)');
    imageRoot.append(defs,group);
    const xml=new XMLSerializer().serializeToString(imageRoot);
    const url=URL.createObjectURL(new Blob([xml],{type:'image/svg+xml;charset=utf-8'}));
    try{
      const image=new Image();image.src=url;await image.decode();
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw Error('Artwork outline is unavailable.');
      ctx.drawImage(image,0,0,width,height);
      const rings=traceSilhouette(readCanvasAlpha(ctx,width,height),width,height);
      return rings.map(ring=>{
        const sampled=ring.map(q=>({x:x+q.x*w/width,y:y+q.y*h/height}));
        const simplified=simplifyExterior(sampled,Math.max(.12,1.15/resolution));
        // Flatten each gentle corner to a shared vector polyline so the
        // displayed outline and the existing motion preview stay identical.
        return roundExterior(simplified,Math.max(.24,pad*.42,1/resolution));
      });
    }finally{URL.revokeObjectURL(url);}
  })();
  exteriorCache.set(nodes,promise);
  return promise;
}
function paintVisibleOutline(target,nodes){
  const layer=svg('g',{id:'visible-outline','pointer-events':'none','aria-hidden':'true'});
  target.append(layer);
  traceArtworkExterior(nodes).then(rings=>{
    if(!layer.isConnected)return;
    const d=outlinePath(rings);
    if(d)layer.append(svg('path',{d,fill:'none',stroke:'#138266','stroke-width':2,'vector-effect':'non-scaling-stroke','stroke-linejoin':'round'}));
  }).catch(()=>{if(layer.isConnected)status('Could not display the artwork outline.');});
}
function renderJobPreview(){
  const d=store.doc, target=benchStage,showPlan=viewPlan&&!previewArtwork;
  updateBenchView();
  if(cachedBenchDoc!==d){
    cachedBenchDoc=d;
    cachedBenchArtwork=svg('g');
    cachedBenchArtwork.append(...d.items.map(n=>benchPaint(n)).filter(Boolean));
  }
  const paper=svg('rect',{width:d.width,height:d.height,class:'canvas-paper'});
  const grid=svg('rect',{width:d.width,height:d.height,fill:'url(#grid)','pointer-events':'none',display:$('show-grid').checked?'inline':'none'});
  target.replaceChildren(paper,grid);
  if(showPlan){const paths=svg('g');paintPaths(paths,viewPlan,d);target.append(paths);}
  else if(d.items.length){target.append(cachedBenchArtwork);paintBenchSelection();}
  if(showFrame)paintVisibleOutline(target,d.items);
  $('bench-frame').setAttribute('aria-pressed',String(showFrame));
  $('job-distance').textContent=viewPlan?viewPlan.distance.toFixed(0)+' mm marked':'—';
  $('job-duration').textContent=viewPlan?'≈ '+Math.ceil(viewPlan.estimatedSeconds/60)+' min':'—';
  $('job-count').textContent=viewPlan?viewPlan.operationCount.toLocaleString()+' passes':'';
  $('job-count').hidden=!viewPlan;
  $('workbench').classList.toggle('showing-toolpaths',!!showPlan);
  document.body.classList.toggle('bench-has-plan',!!viewPlan);
  $('job-warnings').replaceChildren(...(viewPlan?.warnings??[]).map(w=>html('li',w)));
  updateJob();
}
async function generatePlan(){
  if(machineBusy(machine.state)||busy||!store.doc.items.length)return;
  previewArtwork=false;
  $('job-arm').checked=false;
  clearJob();
  const doc=store.doc,revision=++planRevision;
  $('job-notice').hidden=false;$('job-notice').textContent='Calculating toolpaths and generating G-code. No commands are sent to the machine.';
  planning=true;busy=true;updateJob();
  try{
    await new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
    const options=readPlanSettings();
    const plan=await planJob(doc,options);
    if(revision!==planRevision||doc!==store.doc)return;
    viewPlan={...plan,doc,options,canvas:false};
    $('job-notice').hidden=true;
  }catch(error){if(revision===planRevision){$('job-notice').hidden=false;$('job-notice').textContent=messageFor(error);}}
  finally{planning=false;busy=false;renderJobPreview();}
}
function invalidateJob(){
  planRevision++;
  $('job-arm').checked=false;clearJob();draw();renderJobPreview();
  $('job-notice').hidden=true;
  $('job-notice').textContent='Generate a fresh toolpath to check the current artwork and settings.';
}
$('prepare-open').addEventListener('click',()=>changeWorkspace(true));
$('job-show-canvas').onclick=()=>{
  if(machineBusy(machine.state)||busy||!viewPlan||previewArtwork)return;
  previewArtwork=true;renderJobPreview();
};
$('job-show-preview').onclick=()=>{
  if(machineBusy(machine.state)||busy)return;
  if(!viewPlan){generatePlan();return;}
  if(previewArtwork){previewArtwork=false;renderJobPreview();}
};
const dropSurface=$('workbench');
dropSurface.addEventListener('dragover',e=>{if(e.dataTransfer.types.includes('Files'))e.preventDefault();});
dropSurface.addEventListener('drop',e=>{
  if(!e.dataTransfer.types.includes('Files'))return;
  e.preventDefault();if(!machineBusy(machine.state))importFiles(e.dataTransfer.files);
});
$('job-arm').addEventListener('change',updateJob);
function machineAction(fn){return async()=>{try{await fn();}catch(e){$('job-machine-state').textContent=messageFor(e);status(messageFor(e));}finally{updateJob();}};}
$('job-connect').addEventListener('click',machineAction(async()=>{
  if(busy)return;
  if(DEMO||!navigator.serial)throw Error('USB connection is unavailable here.');
  confirmedPower.clear();
  await machine.connectSerial();
  invalidateJob();
}));
$('job-disconnect').addEventListener('click',machineAction(async()=>{await machine.disconnect();invalidateJob();}));
$('job-cancel').addEventListener('click',machineAction(()=>machine.cancel()));
$('tools-toggle').addEventListener('click',()=>setMobileTools(!document.body.classList.contains('mobile-tools')));
$('tools-close').addEventListener('click',()=>{setMobileTools(false);$('tools-toggle').focus();});
const toneKeys=['brightness','contrast','threshold','invert'];
for(const k of toneKeys){
  $(k).addEventListener('input',()=>{if(k!=='invert')$(k+'-value').textContent=k==='threshold'&&!+$(k).value?'Off':$(k).value;});
  $(k).addEventListener('change',()=>{
    const n=single();if(n?.type!=='image'||n.locked)return;
    const raster=Object.fromEntries(toneKeys.map(key=>[key,key==='invert'?$(key).checked:+$(key).value]));
    commit(d=>{designRow(n.id,d.items).n.raster=raster;},'Updated image tones');
  });
}
benchReady=true;
refresh();
try{
  const raw=localStorage.getItem(STORE);
  if(raw){busy=true;await (async()=>{try{replaceProject(await projectFrom(raw));status('A local draft is ready to resume.');}finally{busy=false;if(benchReady)updateJob();}})();}
}catch{status('A previous draft could not be opened. Open a saved project to restore it.');}



refreshBench();
if(location.hash==='#design')changeWorkspace(false);
addEventListener('popstate',()=>changeWorkspace(location.hash!=='#design',false));
