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
  await assert.rejects(planJob({...doc,items:[{...rect,type:'text',text:'Cut text'}]}),/must use Engrave/);
});
