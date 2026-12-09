import {execFileSync} from 'node:child_process';
import {readFile,readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createMachine} from './offline-machine.mjs';

test('Pages package has the shared editor but no machine transport',async()=>{
  execFileSync(process.execPath,[new URL('./build-demo.mjs',import.meta.url).pathname]);
  const dir=new URL('../dist/demo/',import.meta.url);
  assert.deepEqual((await readdir(dir)).sort(),['.nojekyll','index.html','studio']);
  assert.match(await readFile(new URL('studio/demo-config.mjs',dir),'utf8'),/DEMO=true/);
  const deployed=await readFile(new URL('studio/machine.mjs',dir),'utf8');
  assert.equal(deployed,await readFile(new URL('./offline-machine.mjs',import.meta.url),'utf8'));
  assert.doesNotMatch(deployed,/navigator\.|requestPort|requestDevice|WebSocket|XMLHttpRequest|fetch\(/);
});
test('machine actions in the hosted interface never change the disconnected state',async()=>{
  const machine=createMachine();
  for(const action of ['connectSerial','run','traceOutline','cancel','disconnect'])await assert.rejects(machine[action](),/USB connection is unavailable/);
  assert.equal(machine.state.transport,null);
  assert.equal(machine.state.status,'disconnected');
});

test('the published browser bundle resolves every relative editor import',async()=>{
  const html=new URL('../dist/demo/studio/index.html',import.meta.url),seen=new Set();
  const head=await readFile(html,'utf8');
  const [,ref]=head.match(/<script type="module" src="([^"]+)"/);
  const entry=new URL(ref,html);
  assert.match(entry.search,/^\?v=\d/);
  async function visit(file){
    if(seen.has(file.pathname))return;
    seen.add(file.pathname);
    assert.equal(file.search,entry.search);
    const code=await readFile(file,'utf8');
    for(const [,path] of code.matchAll(/\bfrom\s*['"](\.[^'"]+)['"]/g))await visit(new URL(path,file));
  }
  await visit(entry);
  for(const name of ['rulers.mjs','design-masks.mjs','clip-geometry.mjs']){
    assert.ok(seen.has(new URL(name,entry).pathname),name);
  }
});
