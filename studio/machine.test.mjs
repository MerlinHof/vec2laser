import test from 'node:test';
import assert from 'node:assert/strict';
import {createMachine,validateJob} from './machine.mjs';

const limits={maxPower:1000,maxFeed:1000,width:100,height:100};
const job=['M5','G21','G90','G94','G0 X0 Y0','M4 S140','G1 X12.5 Y5 F1000','M5'];
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function fake({mode=1,status='Idle',faultAt=null,ack=true,running=[],invalid=false,power=1000,firmware='',profile=''}={}){
  const writes=[],updates=[];
  let send,disconnect,closed=false,started=false;
  const controller={
    start(fn,close){send=fn;disconnect=close;},
    async write(data){
      assert(!closed);
      writes.push(data);
      queueMicrotask(()=>{
        if(data==='?'){
          if(!invalid)send('<'+(started&&running.length?running.shift():status)+'|MPos:12,18,0|WCO:2,3,0>\r\n');
        }else if(data==='$I\n'){send('[VE');send(`R:1.1h.20190101:${firmware}]\r\nok\r\n`);}
        else if(data==='$$\n')send(`$30=${power}\r\n$31=0\r\n$32=${mode}\r\n${profile}ok\r\n`);
        else if(data===faultAt)send('error:22\r\n');
        else if(data.charAt(0)==='G'||data.charAt(0)==='M'){
          started=true;
          if(ack)send('ok\r\n');
        }
      });
    },
    async close(){closed=true;}
  };
  return {writes,updates,controller,lost(){disconnect(new Error('Cable unplugged.'));},
    machine:createMachine({transportFactory:()=>controller,timeout:30,poll:1,idleTimeout:100,onState:s=>updates.push(s)})};
}

test('whitelist rejects unsafe/unbounded blocks before anything can be streamed',()=>{
  assert.deepEqual(validateJob(job,limits),job);
  for(const index of [0,1,2,3,7])assert.throws(()=>validateJob(job.filter((_,i)=>i!==index),limits));
  for(const unsafe of ['M3 S10','$H','$X','$32=1','G92 X0','G91','G93','G4 P1','G1 X100.1 Y0 F100','G1 X0 Y0 F100','G1 X1 Y2 F1001','M4 S1001','G0 X1 Y2','G1 X1e3 Y0 F1','G1 X1 Y2 F0','G1 X1 Y2 F100 S1001','!','~','\x18','M5\nM3','G1 X-1 Y0 F100']){
    const candidate=job.slice();
    if(unsafe==='M4 S1001')candidate[5]=unsafe;else candidate[6]=unsafe;
    assert.throws(()=>validateJob(candidate,limits),unsafe);
  }
  assert.throws(()=>validateJob(job,{...limits,width:NaN}));
});

test('serial handshake, read-only settings, one acknowledgment per block, completion after Idle',async()=>{
  const rig=fake({running:['Run','Run','Idle']});
  assert.equal(await rig.machine.run(job,limits).catch(e=>e.message),'Connect and verify an idle controller before starting a job.');
  await rig.machine.connectSerial();
  assert.equal(rig.machine.state.status,'ready');
  assert.equal(rig.machine.state.settings.maxPower,1000);
  assert.deepEqual(rig.machine.state.controller.workPosition,[10,15,0]);
  assert.deepEqual(rig.writes,['?','$I\n','$$\n','?']);
  await rig.machine.run(job,limits);
  assert.equal(rig.machine.state.status,'complete');
  assert.equal(rig.machine.state.controller.state,'Idle');
  assert.equal(rig.machine.state.sent,job.length);
  assert.deepEqual(rig.writes,['?','$I\n','$$\n','?','?','$I\n','$$\n','?',...job.map(x=>x+'\n'),'?','?','?']);
  await rig.machine.disconnect();assert.equal(rig.machine.state.status,'disconnected');
});
test('profile reports controller configuration with no additional queries or writes',async()=>{
  const rig=fake({firmware:'Example board',profile:'$20=0\r\n$22=1\r\n$110=3000.0\r\n$111=3500\r\n$130=170.5\r\n$131=170\r\n'});
  await rig.machine.connectSerial();
  assert.deepEqual(rig.machine.state.settings,{
    version:'1.1h.20190101',firmwareInfo:'Example board',maxPower:1000,minPower:0,laserMode:true,
    travelX:170.5,travelY:170,maxFeedX:3000,maxFeedY:3500,homingEnabled:true,softLimitsEnabled:false
  });
  assert.deepEqual(rig.writes,['?','$I\n','$$\n','?']);
});

test('missing, malformed and ambiguous optional metadata stays unknown',async()=>{
  const rig=fake({firmware:'bad\u001bcontrol',profile:'$20=2\r\n$110=0\r\n$111=-100\r\n$130=170\r\n$130=430\r\n$131=170mm\r\n'});
  await rig.machine.connectSerial();
  const {firmwareInfo,travelX,travelY,maxFeedX,maxFeedY,homingEnabled,softLimitsEnabled}=rig.machine.state.settings;
  assert.deepEqual(
    [firmwareInfo,travelX,travelY,maxFeedX,maxFeedY,homingEnabled,softLimitsEnabled],
    Array(7).fill(null)
  );
});

test('controller not Idle or not configured for laser mode is not armed',async()=>{
  for(const params of [{mode:0},{status:'Alarm'},{invalid:true}]){
    const rig=fake(params);
    await assert.rejects(rig.machine.connectSerial());
    assert.equal(rig.machine.state.status,'error');
    assert(!rig.writes.some(x=>x.startsWith('M')||x.startsWith('G')));
  }
  const rig=fake({power:500});
  await rig.machine.connectSerial();
  await assert.rejects(rig.machine.run(job,limits),/\$30/);
  assert.equal(rig.machine.state.status,'ready');
});
test('ack timeout and controller error prevent remaining blocks and stop conservatively',async()=>{
  for(const options of [{ack:false},{faultAt:'G21\n'}]){
    const rig=fake(options);
    await rig.machine.connectSerial();
    await assert.rejects(rig.machine.run(job,limits),/Timed out|error:22/);
    assert.deepEqual(rig.writes.slice(-2),['!','\x18']);
    assert(!rig.writes.includes('M4 S140\n'));
    assert.equal(rig.machine.state.status,'error');
    await assert.rejects(rig.machine.run(job,limits));
  }
});
test('cancel interrupts a pending acknowledgment, and cable loss remains visibly unverified',async()=>{
  const rig=fake({ack:false});
  await rig.machine.connectSerial();
  const running=rig.machine.run(job,limits);
  const rejected=assert.rejects(running,/Job canceled/);
  while(!rig.writes.includes('M5\n'))await delay(1);
  assert(await rig.machine.cancel());
  await rejected;
  assert.equal(rig.machine.state.status,'canceled');
  assert.deepEqual(rig.writes.slice(-2),['!','\x18']);
  const lost=fake({ack:false});
  await lost.machine.connectSerial();
  const result=lost.machine.run(job,limits);
  const stopped=assert.rejects(result,/Machine state is unknown/);
  while(!lost.writes.includes('M5\n'))await delay(1);
  lost.lost();
  await stopped;
  assert.equal(lost.machine.state.status,'error');
  assert.match(lost.machine.state.message,/unknown/);
});
test('no hardware simulator exercises the same acknowledged stream and Idle lifecycle',async()=>{
  const machine=createMachine({poll:5});
  await machine.connectSimulator();
  assert.equal(machine.state.transport,'simulator');
  await machine.run(job,limits);
  assert.equal(machine.state.status,'complete');
  assert.equal(machine.state.sent,job.length);
  await machine.disconnect();
});

test('actual Studio outline generator feeds the simulator without rewriting its output',async()=>{
  const {planJob}=await import('./job.mjs');
  const doc={name:'Integration',width:100,height:100,items:[
    {type:'rect',id:'r',x:52,y:20,w:52,h:23,angle:14,mode:'cut'}
  ]};
  const plan=await planJob(doc,{feed:500,power:150,maxS:1000,origin:'bottom-left'});
  const machine=createMachine({poll:5});
  await machine.connectSimulator();
  await machine.run(plan.gcode,{...limits,maxFeed:500});
  assert.equal(machine.state.status,'complete');
  assert.equal(machine.state.sent,plan.gcode.trim().split('\n').length);
  await machine.disconnect();
});
