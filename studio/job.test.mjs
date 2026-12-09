import {test} from 'node:test';
import assert from 'node:assert/strict';
import {planJob} from './job.mjs';
const rect={id:'a',name:'Rect',type:'rect',x:20,y:15,w:10,h:8,mode:'cut',rx:0};
test('vector passes disarm before traversing and use requested units',async()=>{
  const job=await planJob({width:100,height:75,items:[rect]},{feed:200,power:60,passes:2,maxS:100});
  assert.deepEqual(job.gcode.trim().split('\n').slice(0,7),['M5','G21','G90','G94','G0 X15 Y11','M4 S60','G1 X25 Y11 F200']);
  assert(job.gcode.endsWith('M5\n'));
  assert.equal(job.distance,72);
  assert.equal(job.operationCount,2);
  assert.deepEqual(job.bounds,{minX:15,minY:11,maxX:25,maxY:19});
});
test('converted origin with nested rotation and ignored objects',async()=>{
  const group={type:'group',id:'g',x:50,y:45,w:30,h:30,angle:90,children:[{...rect,x:0,y:0}]};
  const job=await planJob({width:100,height:75,items:[group,{...rect,id:'b',mode:'ignore',x:1000}]},{origin:'bottom-left'});
  assert.deepEqual(job.bounds,{minX:46,minY:25,maxX:54,maxY:35});
});
test('fails closed for offsets, settings and out-of-work-area artwork',async()=>{
  const doc={width:100,height:75,items:[rect]};
  await assert.rejects(planJob(doc,{offsetX:1}),/must be zero/);
  await assert.rejects(planJob(doc,{power:110,maxS:100}),/Power/);
  await assert.rejects(planJob(doc,{passes:1.5}),/whole/);
  await assert.rejects(planJob({...doc,items:[{...rect,x:1}]}),/exceeds the work area/);
  await assert.rejects(planJob({...doc,items:[{...rect,type:'text',text:'字'}]}),/no built-in outlines/);
});

test('SVG arc tessellation keeps exact endpoints and transformed extrema',async()=>{
  const {flattenSVGPath}=await import('./job.mjs');
  const [points]=flattenSVGPath('M 10 0 a 10 5 0 0 1 -20 0',[1,0,1,1,0,0]);
  assert.deepEqual(points[0],{x:10,y:0});
  assert.deepEqual(points.at(-1),{x:-10,y:0});
  assert(Math.abs(Math.max(...points.map(p=>p.y))-5)<1e-8);
  assert(Math.abs(Math.max(...points.map(p=>p.x+p.y))-Math.hypot(10,5))<1e-8);
  const [line]=flattenSVGPath('M 0 0 A 0 1 0 0 1 8 6');
  assert.deepEqual(line,[{x:0,y:0},{x:8,y:6}]);
  assert.throws(()=>flattenSVGPath('M 0 0 A 50000000 50000000 0 1 0 2 4'),/output limits/);
});

test('native corner smoothing changes the generated outline within the same bounds',async()=>{
  const circular=await planJob({width:100,height:75,items:[{...rect,rx:3,cornerSmoothing:0}]});
  const smooth=await planJob({width:100,height:75,items:[{...rect,rx:3,cornerSmoothing:1}]});
  assert.deepEqual(circular.bounds,smooth.bounds);
  assert.notDeepEqual(circular.paths[0].points,smooth.paths[0].points);
});

test('Bézier tessellation includes extrema between regular sample times',async()=>{
  const {flattenSVGPath}=await import('./job.mjs');
  const [points]=flattenSVGPath('M 0 0 Q 1 5 2 0');
  assert.equal(Math.max(...points.map(q=>q.y)),2.5);
});

test('operation settings use their own feed, output, pass count, and duration',async()=>{
  const job=await planJob({width:100,height:75,items:[rect,{...rect,id:'b',mode:'score',x:45}]},{
    operations:{score:{feed:240,power:60,passes:2},cut:{feed:120,power:200,passes:3}}
  });
  assert.deepEqual(job.paths.map(({mode,feed,power,passes})=>[mode,feed,power,passes]),[
    ['score',240,60,2],['cut',120,200,3]
  ]);
  assert.equal(job.operationCount,5);
  assert.equal(job.distance,180);
  assert.equal(job.maxFeed,240);
  assert(Math.abs(job.estimatedSeconds-72/4-108/2-60*job.rapidDistance/1500)<1e-8);
  assert.deepEqual(job.gcode.match(/M4 S\d+/g),['M4 S60','M4 S60','M4 S200','M4 S200','M4 S200']);
  await assert.rejects(planJob({width:100,height:75,items:[rect]},{
    operations:{cut:{power:101}},maxS:100
  }),/Cut · Power/);
});

test('editable text is cut from vector contours and preserves letter counters',async()=>{
  const text={...rect,type:'text',name:'Letter B',text:'B',font:'sans-serif'};
  const job=await planJob({width:100,height:75,items:[text]});
  assert.equal(job.paths.length,3);
  assert(job.paths.every(({mode,points})=>mode==='cut'&&points[0].x===points.at(-1).x&&points[0].y===points.at(-1).y));
});

test('individual letters and strokes get distinct vector operations without rasterizing',async()=>{
  const text={...rect,type:'text',name:'Letters',text:'BB',mode:'ignore',
    textOperations:{'0.0':'mark','0.1.0':'score','0.1.1':'cut'}};
  const job=await planJob({width:100,height:75,items:[text]},{operations:{}});
  assert.deepEqual(job.paths.map(x=>x.mode),['mark','mark','mark','score','cut']);
});

test('outline engraving emits a single letter’s original closed contours, independent of fill spacing',async()=>{
  const text={...rect,type:'text',name:'Letter B',text:'B',font:'sans-serif',mode:'mark',appearance:'fill',textFit:true};
  const source={width:100,height:75,items:[text]};
  const a=await planJob(source,{operations:{mark:{spacing:.05}}});
  const b=await planJob(source,{operations:{mark:{spacing:4}}});
  assert.equal(a.paths.length,3);
  assert.deepEqual(a.paths,b.paths);
  assert(a.paths.every(path=>path.mode==='mark'&&path.points.length>3&&path.points[0].x===path.points.at(-1).x&&path.points[0].y===path.points.at(-1).y));
});

test('natural text width scales uniformly and shorter lines are not stretched',async()=>{
  const {naturalTextWidth,textGlyphs}=await import('./text-outline.mjs');
  const text='Wide line\nB';
  const w=naturalTextWidth(text,'sans-serif',24);
  const a=textGlyphs({text,w,h:24,textFit:true}), b=textGlyphs({text,w:w*2,h:48,textFit:true});
  assert(a.length>0&&a.length===b.length);
  for(let i=0;i<a.length;i++)for(let j=0;j<a[i].commands.length;j++){
    const u=a[i].commands[j].values, v=b[i].commands[j].values;
    u.forEach((value,k)=>assert(Math.abs(2*value-v[k])<.00003));
  }
  assert(textGlyphs({text:'B',w,h:12,textFit:true})[0].d===a.at(-1).commands.map(({type,values})=>type+(values.length?' '+values.map((v,i)=>i%2?Math.round((v-6)*1e5)/1e5:v).join(' '):'')).join(' '));
});

test('engraving precedes cutting regardless of legacy order; all passes follow actual layer order',async()=>{
  const doc={width:100,height:75,items:[{...rect,id:'c',mode:'cut',x:76},{...rect,id:'b',mode:'mark',x:52},rect],
    operationOrder:['cut','score','mark','engrave'],cutOrder:['a','c']};
  const options={operations:{mark:{feed:300},cut:{feed:200,passes:2}}};
  const chosen=await planJob(doc,options);
  assert.deepEqual(chosen.paths.map(p=>p.sourceKey),['b','c','a']);
  assert.deepEqual(chosen.gcode.match(/^G0 X\S+/gm),['G0 X47','G0 X71','G0 X71','G0 X15','G0 X15']);
});

test('layer priority is local to engraving and cuts and cannot override engraving first',async()=>{
  const doc={width:100,height:75,items:[
    {...rect,id:'cut-a',x:20},{...rect,id:'mark-a',x:35,mode:'mark'},
    {...rect,id:'cut-b',x:51},{...rect,id:'mark-b',x:73,mode:'score'}
  ],layerOrder:{engraving:['cut-a','mark-b','mark-a'],cut:['mark-a','cut-b','cut-a']}};
  const result=await planJob(doc);
  assert.deepEqual(result.paths.map(p=>p.layerId),['mark-b','mark-a','cut-b','cut-a']);
});
const clippedGroup=(children,stencil,extra={})=>({
  id:'group-'+stencil.id,name:'Mask group',type:'group',mode:'none',x:50,y:35,w:60,h:40,baseW:60,baseH:40,
  ...extra,clipSource:stencil.id,children:[...children,stencil]
});
const maskShape={id:'stencil',type:'rect',x:0,y:0,w:8,h:20,rx:0,mode:'cut'};
test('mask trims cut lines without cutting the stencil or closing the cropped strokes',async()=>{
  const carrier={...rect,x:0,y:0,w:20,h:10};
  const source={width:100,height:75,items:[clippedGroup([carrier],maskShape)]};
  const job=await planJob(source);
  assert.deepEqual(job.paths.map(({points,layerId})=>({points,layerId})),[
    {points:[{x:46,y:30},{x:54,y:30}],layerId:'a'},
    {points:[{x:54,y:40},{x:46,y:40}],layerId:'a'}
  ]);
  assert.equal(job.distance,16);
  assert.equal((job.gcode.match(/^M5$/mg)??[]).length,3);
  assert.equal((job.gcode.match(/^G0 /mg)??[]).length,2);
});
test('nested masks intersect in artboard millimetres, including flips of the output origin',async()=>{
  const long={...rect,type:'line',x:0,y:0,w:80,h:0};
  const inner=clippedGroup([long],{...maskShape,id:'inside',type:'ellipse',w:18,h:10},{x:0,y:0,angle:90});
  const outer=clippedGroup([inner],{...maskShape,w:42,h:6});
  const job=await planJob({width:100,height:75,items:[outer]},{origin:'bottom-left'});
  assert.deepEqual(job.paths[0].points,[{x:50,y:43},{x:50,y:37}]);
});
test('check visible strokes for work area but never make an out-of-bounds stroke',async()=>{
  const wide={...rect,type:'line',x:0,y:0,w:200,h:0};
  const safe=clippedGroup([wide],maskShape);
  const doc={width:100,height:75,items:[safe]};
  assert.deepEqual((await planJob(doc)).bounds,{minX:46,minY:35,maxX:54,maxY:35});
  await assert.rejects(planJob({...doc,items:[{...safe,x:1}]}),/exceeds the work area/);
  const hidden=clippedGroup([wide],{...maskShape,hidden:true});
  await assert.rejects(planJob({...doc,items:[hidden]}),/No job paths/);
});
