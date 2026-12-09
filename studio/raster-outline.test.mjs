import {test} from 'node:test';
import assert from 'node:assert/strict';
import {traceSilhouette} from './raster-outline.mjs';
function mask(...rows){return traceSilhouette(rows.flatMap(r=>[...r].map(c=>c==='x'?255:0)),rows[0].length,rows.length);}
test('opaque images trace a closed rectangle',()=>{
 assert.deepEqual(mask('xxx','xxx'),[[{x:0,y:0},{x:3,y:0},{x:3,y:2},{x:0,y:2},{x:0,y:0}]]);
});
test('transparent holes are not cut and corner-touching islands stay separate',()=>{
 assert.equal(mask('xxx','x.x','xxx').length,1);
 assert.equal(mask('x.','.x').length,2);
 assert.deepEqual(mask('..','..'),[]);
 assert.equal(mask('.x.','xxx','.x.')[0].length,13);
});
