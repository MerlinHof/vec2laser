import test from 'node:test';
import assert from 'node:assert/strict';
import {
  blank, normalizeProject, makeStore, group, ungroup, duplicate, copyLayers, pasteLayers, moveLayer, align,
  bounds, selectionBounds, multiply, nodeMatrix
} from './model.mjs';
const shape=(id,x,y,w=20,h=10,angle=0)=>({id,type:'rect',x,y,w,h,angle});
const make=items=>normalizeProject({...blank(),items});
const stringify=doc=>JSON.stringify(doc);
const node=(doc,id)=>doc.items.find(n=>n.id===id);
const corners=(doc,id)=>{
  let result;
  const visit=(nodes,parent)=>{
    for(const n of nodes){
      const world=multiply(parent,nodeMatrix(n));
      if(n.children)visit(n.children,world);
      if(n.id!==id)continue;
      result=[[-.5,-.5],[-.5,.5],[.5,-.5],[.5,.5]].flatMap(([x,y])=>[
        world[0]*x*n.w+world[2]*y*n.h+world[4],world[1]*x*n.w+world[3]*y*n.h+world[5]
      ]);
    }
  };
  visit(doc.items,[1,0,0,1,0,0]);
  return result.map(n=>Math.round(n*1e8)/1e8);
};
test('undo, redo, new branch, cancel, no-op/live gesture, failed transaction, replace validation',()=>{
  const store=makeStore(make([shape('a',0,0)]));
  const move=x=>d=>{d.items[0].x=x;return x;};
  assert.equal(store.commit(move(4)),4);
  const old=store.doc;
  store.commit(()=>{});
  assert.equal(store.doc,old);
  assert.throws(()=>store.commit(d=>{move(8)(d);throw Error('abort');}));
  assert.equal(store.doc.items[0].x,4);
  assert.equal(store.begin(),store.doc);
  assert.equal(store.begin(),store.doc);
  move(14)(store.doc);move(25)(store.doc);
  assert(store.cancel());assert.equal(store.doc.items[0].x,4);
  assert(!store.finish());
  store.begin();move(15)(store.doc);assert(store.finish());
  assert(store.undo());assert.equal(store.doc.items[0].x,4);
  assert(store.redo());assert.equal(store.doc.items[0].x,15);
  store.undo();store.commit(move(3));assert(!store.canRedo);
  store.undo();assert.equal(store.doc.items[0].x,4);
  store.undo();assert.equal(store.doc.items[0].x,0);
  assert.throws(()=>store.replace({items:[shape('a',0,0),shape('a',0,0)]}));
  assert.equal(store.doc.items[0].x,0);
  store.replace(blank('New'));assert.equal(store.doc.name,'New');
  assert(!store.canUndo&&!store.canRedo);
});
test('nested groups, rotation, nonuniform scaling, and shear preserve world geometry through ungroup',()=>{
  const doc=make([shape('a',5,9,10,7,28),shape('b',22,-15,4,19,-37),shape('c',-30,-2,25,8,90)]);
  const [inner]=group(doc,['a','b']);
  Object.assign(node(doc,inner),{angle:37,shear:.14,w:45,h:56});
  const [outer]=group(doc,[inner,'c']);
  Object.assign(node(doc,outer),{angle:-53,shear:-.27,w:125,h:95,x:45,y:122});
  const ids=['a','b','c'];
  const original=ids.map(id=>corners(doc,id));
  const selected=ungroup(doc,[outer]);assert.deepEqual(selected,[inner,'c']);
  assert.deepEqual(ids.map(id=>corners(doc,id)),original);
  assert.deepEqual(ungroup(doc,[inner]),['a','b']);
  assert.deepEqual(ids.map(id=>corners(doc,id)),original);
  assert.deepEqual(normalizeProject(stringify(doc)),doc);
});
test('layer actions are stable and duplicates renew IDs at all depths',()=>{
  const doc=make(['a','b','c','d'].map((id,i)=>shape(id,i,0)));
  const [combined]=group(doc,['b','c']);
  const [copy]=duplicate(doc,[combined]);
  assert.notEqual(copy,combined);
  assert(node(doc,copy).children.every((child,i)=>child.id!==node(doc,combined).children[i].id));
  assert.equal(node(doc,copy).x,node(doc,combined).x+5);
  assert(moveLayer(doc,[combined,copy],'up'));
  assert.deepEqual(doc.items.map(n=>n.id),['a','d',combined,copy]);
  assert(!moveLayer(doc,[combined,copy],'up'));
  assert(moveLayer(doc,[combined],'bottom'));
  assert.deepEqual(doc.items.map(n=>n.id),[combined,'a','d',copy]);
  assert.equal(normalizeProject(stringify(doc)).items.length,4);
});
test('alignment respects rotated bounds, with correct union and stable order',()=>{
  const doc=make([shape('a',0,8,40,20,90),shape('b',44,2,20,10,0)]);
  assert(Math.abs(selectionBounds(doc,['a','b']).left+10)<1e-10);
  assert(align(doc,['a','b'],'left'));
  assert(Math.abs(bounds(node(doc,'a')).left-bounds(node(doc,'b')).left)<1e-10);
  assert(align(doc,['a','b'],'center-y'));
  assert(Math.abs(bounds(node(doc,'a')).y-bounds(node(doc,'b')).y)<1e-10);
  assert.deepEqual(doc.items.map(n=>n.id),['a','b']);
  assert.equal(selectionBounds(doc,['missing']),null);
});
test('saved JSON accepts benign defaults but rejects malformed or unsafe metadata',()=>{
  const usable=make([shape('a',25,30)]);
  assert.deepEqual(normalizeProject(JSON.stringify({version:1,doc:usable})),usable);
  for(const input of [
    '', null, {}, {items:[shape('a',NaN,0)]}, {items:[{...shape('a',0,0),w:-50}]},
    {items:[{...shape('a',0,0),mode:'unknown'}]}, {items:[{...shape('a',0,0),fill:'url(javascript:foo)'}]},
    {items:[{...shape('a',0,0),type:'group',children:[]}]}, {items:[shape('a',0,0),shape('a',1,1)]},
    {version:2,doc:usable}
  ])assert.throws(()=>normalizeProject(input));
});
test('round-trips validated appearance, stroke width and multi-megabyte embedded artwork',()=>{
  const svg={id:'img',type:'svg',src:'data:image/svg+xml;base64,'+'A'.repeat(2_100_000),w:40,h:8};
  const styled={...shape('a',0,0),appearance:'both',strokeWidth:.35};
  const project=make([svg,styled]);
  const reopened=normalizeProject(JSON.stringify(project));
  assert.equal(reopened.items[0].src,svg.src);
  assert.equal(reopened.items[1].appearance,'both');
  assert.equal(reopened.items[1].strokeWidth,.35);
  assert.throws(()=>make([{...svg,src:'https://example.com/image.svg'}]));
  assert.throws(()=>make([{...styled,appearance:'arbitrary'}]));
});

test('project operation settings survive JSON and reject invalid numbers',()=>{
  const d=blank();d.operations={cut:{feed:300,power:450,passes:2},engrave:{spacing:.15}};
  assert.deepEqual(normalizeProject(JSON.stringify({version:1,doc:d})).operations,d.operations);
  d.operations.cut.passes=2.5;
  assert.throws(()=>normalizeProject(d),/whole number/);
});

test('editable SVG corner overrides survive normalization and reject malformed values',()=>{
  const svg={id:'a',type:'svg',src:'data:image/svg+xml;base64,c3Zn',cornerRadii:{'0.1':2.5,'1.2':0}};
  assert.deepEqual(make([svg]).items[0].cornerRadii,{'0.1':2.5,'1.2':0});
  assert.throws(()=>make([{...svg,cornerRadii:{impossible:3}}]),/Invalid corner reference/);
  assert.throws(()=>make([{...svg,cornerRadii:{'0.1':-3}}]),/Invalid individual corner radius/);
});

test('inspector top-left position uses artboard origin through transformed groups',async()=>{
  const {artboardSelectionBounds,moveSelectionToArtboard,nodeMatrix}=await import('./model.mjs');
  const items=[{id:'one',type:'rect',x:10,y:15,w:12,h:8,angle:18}];
  const m=nodeMatrix({type:'group',x:120,y:80,angle:32,w:40,h:30,baseW:20,baseH:30});
  const ids=['one'];
  const original=artboardSelectionBounds(items,ids,m);
  moveSelectionToArtboard(items,ids,m,'x',0);
  assert.ok(Math.abs(artboardSelectionBounds(items,ids,m).top-original.top)<1e-9);
  moveSelectionToArtboard(items,ids,m,'y',0);
  const b=artboardSelectionBounds(items,ids,m);
  assert.ok(Math.abs(b.left)<1e-9&&Math.abs(b.top)<1e-9);
  assert.ok(Math.abs(b.w-original.w)<1e-9&&Math.abs(b.h-original.h)<1e-9);
});

test('layer clipboard preserves paint order, issues fresh IDs, and leaves original geometry unchanged',()=>{
  const doc=make([shape('back',20,30),shape('front',40,50)]);
  const copies=copyLayers(doc.items,['front','back']);
  assert.deepEqual(copies.map(n=>n.id),['back','front']);
  doc.items[0].x=0;
  let ids=pasteLayers(doc.items,copies,5,7);
  assert.equal(new Set(doc.items.map(n=>n.id)).size,4);
  assert.deepEqual(doc.items.slice(-2).map(n=>n.id),ids);
  assert.deepEqual(doc.items.slice(-2).map(n=>[n.x,n.y]),[[25,37],[45,57]]);
  pasteLayers(doc.items,copies);
  assert.equal(new Set(doc.items.map(n=>n.id)).size,6);
  assert.equal(copies[0].x,20);
});

test('pasting a masked group points to its new mask layer rather than the original',()=>{
  const doc=make([shape('content',10,20),shape('mask',12,22)]);
  const [id]=group(doc,['content','mask']);
  const root=node(doc,id);
  root.clipSource='mask';
  const [cloneID]=pasteLayers(doc.items,copyLayers(doc.items,[id]));
  const pasted=node(doc,cloneID);
  assert.equal(root.clipSource,'mask');
  assert.notEqual(pasted.clipSource,root.clipSource);
  assert.equal(pasted.clipSource,pasted.children.find(n=>n.id!==root.clipSource&&n.id===pasted.clipSource).id);
  assert.doesNotThrow(()=>normalizeProject(doc));
});
