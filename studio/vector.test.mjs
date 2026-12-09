import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePath,serializePath,pathHandles,roundedRectPath,straightCornerIndexes,MAX_PATH_SEGMENTS} from './vector.mjs';

test('canonicalizes relative paths, multiple move pairs, horizontal and vertical segments',()=>{
  assert.equal(serializePath(parsePath('m10,10 5 6 h-5 v2 z m2 3')), 'M 10 10 L 15 16 L 10 16 L 10 18 Z M 12 13');
});

test('reflected controls apply only after the matching curve family',()=>{
  const commands=parsePath('M0 0 C1 2 3 4 5 6 s5 6 7 8 q2 3 4 5 t8 9 L1 2 T5 6');
  assert.deepEqual(commands.map(({values})=>values),[
    [0,0],[1,2,3,4,5,6],[7,8,10,12,12,14],[14,17,16,19],[18,21,24,28],[1,2],[1,2,5,6]
  ]);
});

test('supports compact arc flags, exponent coordinates and repeated arcs',()=>{
  const commands=parsePath('M1e1-.5 A10 2 45 0130-7, 5 6 0 1 0 40 50');
  assert.deepEqual(commands[1],{type:'A',values:[10,2,45,0,1,30,-7]});
  assert.deepEqual(commands[2],{type:'A',values:[5,6,0,1,0,40,50]});
  assert.deepEqual(parsePath(serializePath(commands)),commands);
});

test('rejects invalid input rather than editing only a prefix',()=>{
  for(const path of ['L0 0','M','M0 0 X1 2','M0 0 L1','M0 0,','M,0 0','M0 0 A1 1 0 2 0 3 3','M0 0 A-1 1 0 0 0 3 3','M0 0 L1e309 4','M0 0 Z 3 3','M0 0 '+ 'L1 1 '.repeat(MAX_PATH_SEGMENTS)]){
    assert.throws(()=>parsePath(path),undefined,path.slice(0,40));
  }
  assert.throws(()=>serializePath([{type:'C',values:[1]}]));
  assert.throws(()=>serializePath([{type:'M',values:[Infinity,1]}]));
});

test('path handles refer to exact editable coordinates and distinguish cubic handles',()=>{
  const commands=parsePath('M0 0 C2 3 4 5 6 7 A8 9 10 0 1 12 13 Z');
  const handles=pathHandles(commands);
  assert.deepEqual(handles.map(h=>[h.index,h.point,h.kind]),[[0,0,'anchor'],[1,0,'control'],[1,2,'control'],[1,4,'anchor'],[2,5,'anchor']]);
  const {index,point}=handles[2];
  commands[index].values[point]+=2;
  assert.equal(pathHandles(commands)[2].x,6);
});

test('smooth rectangles keep dimensions and clamp invalid corner sizes',()=>{
  const circular=parsePath(roundedRectPath(-10,-5,20,10,99));
  const smooth=parsePath(roundedRectPath(-10,-5,20,10,5,1));
  assert.deepEqual(circular[0],{type:'M',values:[-5,-5]});
  assert.ok(circular[2].values[0]<smooth[2].values[0]);
  assert.deepEqual(circular[2].values.slice(-2),smooth[2].values.slice(-2));
  for(const {x,y} of pathHandles(smooth))assert.ok(x>=-10&&x<=10&&y>=-5&&y<=5);
  assert.equal(serializePath(parsePath(roundedRectPath(0,0,12,8,-2))), 'M 0 0 L 12 0 L 12 8 L 0 8 Z');
});

test('independent strokes preserve curve controls, subpath starts and closing edges',async()=>{
  const {individualSegments}=await import('./vector.mjs');
  const input='M 1 2 H 5 Q 9 10 11 2 Z M 20 21 A 4 5 0 0 1 24 30';
  assert.deepEqual(individualSegments(parsePath(input)).map(serializePath),[
    'M 1 2 L 5 2','M 5 2 Q 9 10 11 2','M 11 2 L 1 2','M 20 21 A 4 5 0 0 1 24 30'
  ]);
});

test('rounding makes tangent cubic corners without consuming short edges',async()=>{
  const {roundPolyline}=await import('./vector.mjs');
  const box=parsePath('M0 0 L6 0 L6 3 L0 3 Z');
  const soft=roundPolyline(box,100);
  assert.equal(soft.filter(s=>s.type==='C').length,4);
  assert.equal(soft.at(-1).type,'Z');
  assert(soft.every(({values})=>values.every((v,i)=>v>=0&&v<=(i%2?3:6))));
  const open=roundPolyline(parsePath('M0 0 L10 0 L10 10'),2,.5);
  assert.deepEqual(open[0].values,[0,0]);assert.deepEqual(open.at(-1).values,[10,10]);
});

test('individual corner radii round separate anchors and preserve explicitly sharp ones',async()=>{
  const {roundPolyline}=await import('./vector.mjs');
  const src=parsePath('M0 0 H40 V40 H0 Z');
  assert.deepEqual(straightCornerIndexes(src),[0,1,2,3]);
  const rounded=roundPolyline(src,4,0,i=>({0:0,1:2,2:7})[i]);
  assert.deepEqual(rounded.filter(c=>c.type==='C').map(c=>c.values.slice(-2).map(Math.round)),[
    [40,2],[33,40],[0,36]
  ]);
  assert.equal(serializePath(rounded).startsWith('M 0 0 L 38 0'),true);
  assert.deepEqual(straightCornerIndexes(parsePath('M0 0 L10 0 L10 10 M20 20 H30 V30')),[1,4]);
  assert.deepEqual(straightCornerIndexes(parsePath('M0 0 L5 0 L10 0')),[]);
});
