import test from 'node:test';
import assert from 'node:assert/strict';
import {commandsFromPen,splitVectorCommand} from './design-vectors.mjs';
import {parsePath,serializePath} from './vector.mjs';

test('pen anchors make an open or closed path without duplicating a straight closing edge',()=>{
  const points=[{anchor:[0,0]},{anchor:[8,2]},{anchor:[7,7]}];
  assert.equal(serializePath(commandsFromPen(points)),'M 0 0 L 8 2 L 7 7');
  assert.equal(serializePath(commandsFromPen(points,true)),'M 0 0 L 8 2 L 7 7 Z');
});
test('pen retains paired handles into adjacent segments and the closing stroke',()=>{
  const points=[{anchor:[0,0],out:[0,-2],in:[0,2]},{anchor:[10,0],out:[12,2],in:[8,-2]},{anchor:[7,7]}];
  assert.equal(serializePath(commandsFromPen(points,true)),'M 0 0 C 0 -2 8 -2 10 0 C 12 2 7 7 7 7 C 7 7 0 2 0 0 Z');
});
test('splitting a cubic uses its exact midpoint and does not mutate the source',()=>{
  const source=parsePath('M0 0 C0 12 16 12 16 0 Z');
  const split=splitVectorCommand(source,1);
  assert.equal(serializePath(split),'M 0 0 C 0 6 4 9 8 9 C 12 9 16 6 16 0 Z');
  assert.equal(serializePath(source),'M 0 0 C 0 12 16 12 16 0 Z');
});
test('quadratic and straight segments split but arc, move and close do not',()=>{
  const source=parsePath('M0 0 Q12 12 24 0 L24 10 A5 5 0 0 0 20 20 Z');
  assert.equal(serializePath(splitVectorCommand(source,1)),'M 0 0 Q 6 6 12 6 Q 18 6 24 0 L 24 10 A 5 5 0 0 0 20 20 Z');
  assert.match(serializePath(splitVectorCommand(source,2)),/L 24 5 L 24 10/);
  for(const i of [0,3,4,8])assert.equal(splitVectorCommand(source,i),null);
});
