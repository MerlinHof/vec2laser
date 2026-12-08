import {execFileSync} from 'node:child_process';
import {readFile, readdir} from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import {createMachine} from './demo-machine.mjs';

test('Pages package contains only the simulator and static studio',async()=>{
  execFileSync(process.execPath,[new URL('./build-demo.mjs',import.meta.url).pathname]);
  const dir=new URL('../dist/demo/',import.meta.url);
  assert.deepEqual((await readdir(dir)).sort(),['.nojekyll','index.html','studio']);
  assert.match(await readFile(new URL('studio/demo-config.mjs',dir),'utf8'),/DEMO=true/);
  const deployed=await readFile(new URL('studio/machine.mjs',dir),'utf8');
  assert.equal(deployed,await readFile(new URL('./demo-machine.mjs',import.meta.url),'utf8'));
  assert.doesNotMatch(deployed,/navigator\.|requestPort|requestDevice|WebSocket|XMLHttpRequest|fetch\(/);
});
test('simulator rejects hardware and runs and cancels previews',async()=>{
  const machine=createMachine();
  await assert.rejects(machine.connectSerial(),/unavailable/);
  assert.equal(machine.state.transport,null);
  await machine.connectSimulator();
  const running=machine.run('G90\nG21\nM5');
  await machine.cancel();
  await running;
  assert.equal(machine.state.status,'ready');
  await machine.run('G90\nG21\nM5');
  assert.equal(machine.state.status,'complete');
  assert.equal(machine.state.sent,3);
  await machine.disconnect();
  assert.equal(machine.state.transport,null);
});
