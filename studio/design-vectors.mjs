import {pathHandles,serializePath,straightCornerIndexes} from './vector.mjs';
import {pathToArtwork,updateVectorPath,roundVectorSource,vectorElements,vectorGeometry} from './vector-editor.mjs';

export function commandsFromPen(points,closed=false){
  if(!points.length)return [];
  const first=points[0], out=[{type:'M',values:[...first.anchor]}];
  for(let i=1;i<points.length+(closed?1:0);i++){
    const a=points[i-1],b=points[i%points.length];
    if(a.out||b.in)out.push({type:'C',values:[...(a.out??a.anchor),...(b.in??b.anchor),...b.anchor]});
    else if(i<points.length)out.push({type:'L',values:[...b.anchor]});
  }
  if(closed)out.push({type:'Z',values:[]});
  return out;
}

const clone=commands=>commands.map(c=>({type:c.type,values:[...c.values]}));
const mid=(a,b)=>a.map((v,i)=>(v+b[i])/2);
function incoming(commands,i){
  return i>0&&i<commands.length&&commands[i-1].type!=='Z'&&commands[i].type!=='M'?commands[i-1].values.slice(-2):null;
}
export function splitVectorCommand(commands,i){
  const next=clone(commands),c=next[i],start=incoming(next,i);
  if(!c||!start||!['L','Q','C'].includes(c.type))return null;
  const end=c.values.slice(-2), a=c.values.slice(0,2);
  let split;
  if(c.type==='L')split=[mid(start,end),end];
  else if(c.type==='Q'){
    const left=mid(start,a),right=mid(a,end);
    split=[[...left,...mid(left,right)],[...right,...end]];
  }else{
    const b=c.values.slice(2,4),p=mid(start,a),q=mid(a,b),r=mid(b,end);
    const l=mid(p,q),m=mid(q,r),joint=mid(l,m);
    split=[[...p,...l,...joint],[...m,...r,...end]];
  }
  next.splice(i,1,...split.map(values=>({type:c.type,values})));
  return next;
}
export function createCanvasVectors({$,stage,artwork,svg,coords,penCoords=coords,penMatrix=()=>[1,0,0,1,0,0],refresh,draw,focusCanvas,status,getSingle,choose,add,change}){
  let mode=null,pen=[],pointer=null,hover=null,edit=null,active=null;
  const cache=new WeakMap();
  const geometry=n=>{
    const source=n.vectorBase??n.src,hit=cache.get(n);
    if(hit?.source===source)return hit.geometry;
    const geometry=vectorGeometry(source);cache.set(n,{source,geometry});return geometry;
  };
  const B=()=>stage.getScreenCTM();
  const xy=p=>[p.x,p.y].map(v=>Math.round(v*1000)/1000);
  const world=(m,xy)=>new DOMPoint(...xy).matrixTransform(m);
  const cpoint=(e,m)=>new DOMPoint(e.clientX,e.clientY).matrixTransform(m.inverse());
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const pixels=()=>Math.max(.000001,Math.hypot(B()?.a??1,B()?.b??0));
  const penPoint=e=>{
    const p=penCoords(e),t=$('snap').checked?5:0;
    return t?[Math.round(p.x/t)*t,Math.round(p.y/t)*t]:xy(p);
  };
  function initializeMode(next){
    const was=pointer;pointer=null;
    if(was&&stage.hasPointerCapture(was.id))stage.releasePointerCapture(was.id);
    mode=next;pen=[];hover=null;edit=null;active=null;
  }
  function sameNode(){
    const n=getSingle();
    return n?.id===edit?.id&&!n.locked&&n.type==='svg'?n:null;
  }
  function sync(){
    if(mode==='points'&&!sameNode())initializeMode(null);
    const state=mode==='pen',points=mode==='points';
    stage.classList.toggle('pen-active',state);
    stage.classList.toggle('points-active',points);
    document.querySelectorAll('[data-add="vector"]').forEach(el=>el.setAttribute('aria-pressed',String(state)));
    $('vector-open').setAttribute('aria-pressed',String(points));
    $('vector-tools').hidden=!mode;
    $('vector-guide').textContent=state?'Click to add points · Drag to curve':'Drag points or handles · Esc to finish';
    $('pen-finish').hidden=!state;
    $('pen-close').hidden=!state;
    $('pen-cancel').textContent=state?'Cancel':'Done';
    $('pen-finish').disabled=pen.length<2;
    $('pen-close').disabled=pen.length<3;
    $('point-controls').hidden=!points||!active;
    if(points&&active){
      const commands=edit.temp??geometry(sameNode())[edit.index],c=commands?.[active.index];
      if(c&&c.values[active.point]!==undefined){
        const matrix=pointToArtboard();
        if(matrix){
          const p=world(matrix,c.values.slice(active.point,active.point+2));
          for(const [id,k] of [['point-x','x'],['point-y','y']])if(document.activeElement!==$(id))$(id).value=Math.round(p[k]*1000)/1000;
        }
        const isCorner=active.point===c.values.length-2&&straightCornerIndexes(commands).includes(active.index);
        $('point-corner-row').hidden=!isCorner;
        const field=$('point-corner-radius');
        if(isCorner&&document.activeElement!==field){
          field.placeholder=String(sameNode().rx??0);
          field.value=sameNode().cornerRadii?.[edit.index+'.'+active.index]??'';
        }
        $('point-add').disabled=!incoming(commands,active.index)||!['L','Q','C'].includes(c.type);
        $('point-delete').disabled=active.point!==c.values.length-2||['M','Z'].includes(c.type)||commands.filter(c=>c.type!=='M'&&c.type!=='Z').length<2;
      }else {$('point-controls').hidden=true;}
    }
  }
  function cancel(){
    if(!mode)return false;
    initializeMode(null);refresh();return true;
  }
  function penMode(){
    if(mode==='pen')return cancel();
    initializeMode('pen');refresh();focusCanvas();
    status('Pen active. Click to add points, or drag to make a curve.');
  }
  function renderedVector(id,index){
    const layer=[...artwork.querySelectorAll('[data-id]')].find(n=>n.dataset.id===id),root=layer?.querySelector('svg');
    return root?vectorElements(root).filter(el=>!el.classList.contains('hit-stroke'))[index]:null;
  }
  // SVG coordinates may be in arbitrary viewBox units. Use the same
  // transforms as the canvas to express an anchor in artboard millimetres.
  function pointToArtboard(){
    const shape=renderedVector(edit.id,edit.index)?.getScreenCTM(),board=B();
    return shape&&board?board.inverse().multiply(shape):null;
  }
  function editMode(n,target){
    if(mode==='points'&&sameNode()===n&&!target)return cancel();
    const available=geometry(n),root=target?.closest('svg');
    let index=root&&root!==stage?vectorElements(root).filter(el=>!el.classList.contains('hit-stroke')).indexOf(target):null;
    if(index===-1&&target?.classList.contains('hit-stroke'))index=vectorElements(root).filter(el=>!el.classList.contains('hit-stroke')).indexOf(target.nextElementSibling);
    if(!available[index])index=available.findIndex(Boolean);
    if(index<0){status('This SVG has no editable paths.');return;}
    initializeMode('points');edit={id:n.id,index,temp:null};choose(n.id);focusCanvas();
    status('Drag anchors or Bézier handles to edit this vector.');
  }
  function finish(close){
    if(pen.length<(close?3:2)||pointer)return;
    const shape=pathToArtwork(commandsFromPen(pen,close));
    initializeMode(null);
    add(shape,close);focusCanvas();
  }
  function rebuild(el,source){
    el.src=roundVectorSource(source,el.rx??0,el.cornerSmoothing??0,el.w,el.h,el.cornerRadii);
    if(el.rx||el.vectorBase||el.cornerRadii)el.vectorBase=source;
  }
  function save(commands,changeIndices){
    const n=sameNode();
    if(!n)return;
    const source=updateVectorPath(n.vectorBase??n.src,edit.index,commands);
    change(n.id,el=>{
      if(changeIndices&&el.cornerRadii){
        const eligible=new Set(straightCornerIndexes(commands));
        el.cornerRadii=Object.fromEntries(Object.entries(el.cornerRadii).flatMap(([key,radius])=>{
          const [path,point]=key.split('.').map(Number);
          if(path!==edit.index)return [[key,radius]];
          const next=changeIndices(point);
          return eligible.has(next)?[[path+'.'+next,radius]]:[];
        }));
        if(!Object.keys(el.cornerRadii).length)delete el.cornerRadii;
      }
      rebuild(el,source);
    });
  }
  $('point-corner-radius').onchange=e=>{
    const n=sameNode(),field=e.target;
    if(!n||!edit||!active||$('point-corner-row').hidden||!field.checkValidity())return;
    const value=field.valueAsNumber, key=edit.index+'.'+active.index;
    try{change(n.id,el=>{
      const source=el.vectorBase??el.src;
      const radii={...el.cornerRadii};
      if(field.value==='')delete radii[key];else radii[key]=value;
      if(Object.keys(radii).length)el.cornerRadii=radii;else delete el.cornerRadii;
      rebuild(el,source);
    });}catch(error){status(error.message);}
  };
  function trimPoint(){
    if(!edit||!active||$('point-delete').disabled)return false;
    const commands=clone(geometry(sameNode())[edit.index]);
    commands.splice(active.index,1);
    // Keep every subpath drawable and avoid dangling closes.
    if(commands.some((c,i)=>c.type==='M'&&(!commands[i+1]||['M','Z'].includes(commands[i+1].type))))return false;
    const removed=active.index;active=null;try{save(commands,i=>i===removed?-1:i-(i>removed));}catch(e){status(e.message);}
    return true;
  }
  $('point-delete').onclick=trimPoint;
  $('point-add').onclick=()=>{
    if(!edit||!active)return;
    const split=splitVectorCommand(geometry(sameNode())[edit.index],active.index);
    if(!split)return;
    active.point=split[active.index].values.length-2;
    const inserted=active.index;try{save(split,i=>i+(i>=inserted));}catch(e){status(e.message);}
  };
  function move(commands,index,point,x,y){
    const values=commands[index].values,[dx,dy]=[x-values[point],y-values[point+1]],c=commands[index],after=commands[index+1];
    values[point]=x; values[point+1]=y;
    if(point!==values.length-2)return;
    if(c.type==='C'||c.type==='Q'){values[point-2]+=dx;values[point-1]+=dy;}
    if(after?.type==='C'){after.values[0]+=dx;after.values[1]+=dy;}
  }
  for(const [id,k] of [['point-x','x'],['point-y','y']])$(id).onchange=e=>{
    if(!active||!edit||!Number.isFinite(e.target.valueAsNumber))return;
    const commands=clone(geometry(sameNode())[edit.index]),p=commands[active.index].values.slice(active.point,active.point+2);
    const matrix=pointToArtboard();if(!matrix)return;
    const mm=world(matrix,p);mm[k]=e.target.valueAsNumber;
    const local=mm.matrixTransform(matrix.inverse());
    move(commands,active.index,active.point,local.x,local.y);
    try{save(commands);}catch(error){status(error.message);}
  };
  $('pen-cancel').onclick=()=>{cancel();focusCanvas();};
  $('pen-close').onclick=()=>finish(true);
  $('pen-finish').onclick=()=>finish(false);
  function paint(g){
    if(!mode)return false;
    sync();
    const size=1/pixels(),path=(d,cls)=>svg('path',{d,class:cls});
    if(mode==='pen'){
      g.setAttribute('transform',`matrix(${penMatrix().join(' ')})`);
      const preview=hover&&!pointer&&pen.length?[...pen,{anchor:hover}]:pen;
      if(preview.length>1)g.append(path(serializePath(commandsFromPen(preview)),'design-vector-draft'));
      for(const [i,p] of pen.entries()){
        if(p.out)g.append(svg('line',{x1:p.in[0],y1:p.in[1],x2:p.out[0],y2:p.out[1],class:'design-vector-connector'}));
        g.append(svg('circle',{cx:p.anchor[0],cy:p.anchor[1],r:(i===0?5:3.5)*size,class:'design-vector-point'+(i===0?' is-picked':'')}));
      }
    }else if(mode==='points'){
      const n=sameNode();
      if(!n)return false;
      const shape=renderedVector(n.id,edit.index),sm=shape?.getScreenCTM();
      const commands=edit.temp??geometry(n)[edit.index];
      if(!sm||!commands)return false;
      const matrix=B().inverse().multiply(sm), overlay=path(serializePath(commands),'design-vector-outline');
      overlay.setAttribute('transform',`matrix(${[matrix.a,matrix.b,matrix.c,matrix.d,matrix.e,matrix.f].join(' ')})`);
      g.append(overlay);
      const points=pathHandles(commands), anchors=new Map(points.filter(p=>p.kind==='anchor').map(p=>[p.index,p]));
      for(const h of points.filter(p=>p.kind==='control')){
        const anchor=h.point===0&&commands[h.index].type==='C'?anchors.get(h.index-1):anchors.get(h.index);
        if(!anchor)continue;
        const a=world(matrix,[anchor.x,anchor.y]),b=world(matrix,[h.x,h.y]);
        g.append(svg('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:'design-vector-connector'}));
      }
      for(const h of points){
        const p=world(matrix,[h.x,h.y]),className='design-vector-point'+(h.index===active?.index&&h.point===active.point?' is-picked':'');
        const attrs={class:className,'data-point-index':h.index,'data-point-offset':h.point, ...(h.kind==='control'?{'data-side':'handle'}:{})};
        g.append(h.kind==='control'?svg('circle',{...attrs,cx:p.x,cy:p.y,r:4.7*size}):svg('rect',{...attrs,x:p.x-5*size,y:p.y-5*size,width:10*size,height:10*size,rx:1.6*size}));
      }
    }
    return true;
  }
  function down(e){
    if(!mode||e.button!==0)return false;
    if(pointer)return true;
    if(mode==='pen'){
      const p=penPoint(e);
      if(pen.length>=3&&distance(xy(penCoords(e)),pen[0].anchor)*pixels()*Math.hypot(...penMatrix().slice(0,2))<=12){finish(true);return true;}
      if(pen.length>=1200){status('Finish this path before adding more points.');return true;}
      if(pen.length&&distance(p,pen.at(-1).anchor)*pixels()<1)return true;
      pen.push({anchor:p});hover=null;
      pointer={id:e.pointerId,x:e.clientX,y:e.clientY,before:pen.length-1};
      stage.setPointerCapture(e.pointerId);draw();
    }else{
      const meta=e.target.dataset;
      if(meta.pointIndex!==undefined){
        active={index:+meta.pointIndex,point:+meta.pointOffset};
        const matrix=renderedVector(edit.id,edit.index)?.getScreenCTM();
        if(!matrix)return true;
        pointer={id:e.pointerId,matrix,original:clone(geometry(sameNode())[edit.index])};
        stage.setPointerCapture(e.pointerId);draw();
      }else{
        const id=e.target.closest('[data-id]')?.dataset.id;
        if(id===edit.id)editMode(sameNode(),e.target);else cancel();
      }
    }
    return true;
  }
  function movePointer(e){
    if(mode==='pen'){
      if(pointer?.id===e.pointerId){
        const p=pen.at(-1),q=xy(penCoords(e));
        if(e.shiftKey){
          const dx=q[0]-p.anchor[0],dy=q[1]-p.anchor[1],r=Math.hypot(dx,dy),a=Math.round(Math.atan2(dy,dx)/(Math.PI/4))*Math.PI/4;
          q[0]=p.anchor[0]+r*Math.cos(a);q[1]=p.anchor[1]+r*Math.sin(a);
        }
        if(Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y)>4){p.out=q;p.in=p.anchor.map((v,i)=>2*v-q[i]);}
      } else if(!pointer&&e.pointerType!=='touch'){hover=penPoint(e);}
      draw();
    }else if(mode==='points'&&pointer?.id===e.pointerId){
      const p=cpoint(e,pointer.matrix),commands=clone(pointer.original);
      move(commands,active.index,active.point,Math.round(p.x*1000)/1000,Math.round(p.y*1000)/1000);
      edit.temp=commands;draw();
    }
  }
  function end(e,accepted){
    if(pointer?.id!==e.pointerId)return;
    const p=pointer;pointer=null;
    if(!accepted&&mode==='pen')pen.length=p.before;
    if(mode==='points'&&edit.temp){
      const commands=edit.temp;edit.temp=null;
      if(accepted){try{save(commands);}catch(error){status(error.message);}}
    }
    draw();
  }
  function key(e){
    if(!mode)return false;
    if(e.key==='Escape'){cancel();return true;}
    if(pointer)return false;
    if(e.key==='Enter'){if(mode==='pen')finish(false);else cancel();return true;}
    if(['Delete','Backspace'].includes(e.key)){
      if(mode==='pen'){pen.pop();draw();}else trimPoint();
      return true;
    }
    return false;
  }
  function finishForHandoff(){
    if(mode!=='pen'){cancel();return true;}
    if(pointer||pen.length===1)return false;
    if(pen.length>=2)finish(false);
    else cancel();
    return true;
  }
  return {sync,paint,down,move:movePointer,end,key,cancel,finishForHandoff,pen:penMode,edit:editMode,roundable(n){
    // Avoid parsing an unchanged SVG on every inspector redraw.
    return n?.type==='svg'&&geometry(n).some(c=>straightCornerIndexes(c).length>0);
  }};
}
