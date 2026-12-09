import test from 'node:test';
import assert from 'node:assert/strict';
import {canvasViewBox,rulerTicks} from './rulers.mjs';

test('a viewport pan shifts the same millimetre ticks by the exact screen delta',()=>{
  const base=rulerTicks(0,800,400,2),shifted=rulerTicks(0,800,310,2);
  assert.equal(base.find(t=>t.label==='0').px,400);
  assert.equal(shifted.find(t=>t.label==='0').px,310);
  assert.ok(base.some(t=>t.mm<0));
  for(const a of base){
    const b=shifted.find(t=>t.mm===a.mm);
    if(b)assert.equal(a.px-b.px,90);
  }
});
test('extreme zoom adapts spacing while keeping fractional ticks exact',()=>{
  const ticks=rulerTicks(32,900,60,500);
  assert.ok(ticks.some(t=>t.label==='0.2'));
  assert.ok(ticks.every(t=>Math.abs(t.px-(60+t.mm*500))<1e-8));
  assert.ok(ticks.length<100);
});
test('shared view centers artboard in the space right of the rail',()=>{
  const [x,y,w,h]=canvasViewBox(1280,800,300,200,352);
  assert.ok(Math.abs((150-x)*1280/w-816)<1e-8);
  assert.ok(Math.abs((100-y)*800/h-400)<1e-8);
  assert.equal(w/h,1280/800);
});
