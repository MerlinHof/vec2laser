const DEFAULT_TIMEOUT=2500;
const MAX_JOB_LINES=550001;
const DEC='(?:[0-9]+(?:\\.[0-9]+)?|\\.[0-9]+)';
const axisLine=new RegExp('^G([01]) X('+DEC+') Y('+DEC+')(?: F('+DEC+'))?(?: S('+DEC+'))?$');
const feedLine=new RegExp('^G1 F('+DEC+')$');
const armLine=new RegExp('^M4 S('+DEC+')$');
const statusLine=/^<([A-Za-z]+(?::\d+)?)(?:\|([^>]*))?>$/;
const cancelError=()=>new Error('Job canceled. Recheck the machine and work zero, then reconnect before any new run.');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));

function limit(value,max,label){
  if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>max)throw new Error('Invalid '+label+'.');
  return value;
}

// Only the Studio generator's deliberately limited absolute XY dialect can
// enter a controller stream. No arbitrary G-code, firmware writes, offset
// changes, homing, spindle mode, dwell, realtime commands, or arc geometry.
export function validateJob(input,{maxPower,maxFeed,width,height}={}){
  const powerMax=limit(maxPower,1000000,'power ceiling');
  const feedMax=limit(maxFeed,100000,'feed ceiling');
  const xMax=limit(width,100000,'work width'),yMax=limit(height,100000,'work height');
  if(typeof input!=='string'&&!Array.isArray(input))throw new Error('No generated job.');
  if(typeof input==='string'&&input.length>40_000_000)throw new Error('Job too large.');
  const source=typeof input==='string'?input.split(/\r?\n/):input;
  if(source.length>MAX_JOB_LINES)throw new Error('Too many job commands.');
  const lines=[];
  let metric=false,absolute=false,perMinute=false,positioned=false,armed=false,feed=0,passed=false,moves=0,x=null,y=null;
  for(let i=0;i<source.length;i++){
    const raw=source[i];
    const fail=reason=>{throw new Error('Job line '+(i+1)+': '+reason);};
    if(typeof raw!=='string'||/[\x00-\x08\x0A-\x1F\x7F-\x9F]/.test(raw)||raw.length>300)
      fail('invalid or unsafe text');
    const line=raw.split(';',1)[0].trim().toUpperCase().replace(/\s+/g,' ');
    if(!line)continue;
    if(!lines.length&&line!=='M5')fail('must begin with laser off (M5)');
    const xy=axisLine.exec(line),f=feedLine.exec(line),a=armLine.exec(line);
    if(line==='M5'){armed=false;}
    else if(line==='G21'||line==='G90'||line==='G94'){
      if(moves||armed)fail('units and positioning must be established before motion');
      if(line==='G21')metric=true;else if(line==='G90')absolute=true;else perMinute=true;
    }else if(xy){
      if(!metric||!absolute||!perMinute)fail('requires G21, G90 and G94 before motion');
      const [_,code,nx,ny,nf,ns]=xy;
      if(+nx>xMax||+ny>yMax)fail('outside the declared work area');
      if(code==='0'){
        if(armed||nf!==undefined||ns!==undefined)fail('rapid moves require laser off and only X/Y');
        positioned=true;
      }else{
        if(!armed||!positioned)fail('work moves need a positioned, dynamically armed path');
        if(nf!==undefined){feed=+nf;if(feed<=0||feed>feedMax)fail('feed exceeds the declared limits');}
        if(!feed)fail('work move has no validated feed');
        if(ns!==undefined&&+ns>powerMax)fail('power exceeds the declared limit');
        if(+nx===x&&+ny===y)fail('zero-length work move');
        passed=true;
      }
      x=+nx;y=+ny;moves++;
    }else if(f){
      if(!metric||!absolute||armed)fail('set feed with laser off after G21 and G90');
      feed=+f[1];if(feed<=0||feed>feedMax)fail('feed exceeds the declared limits');
    }else if(a){
      if(armed||!positioned||!metric||!absolute||+a[1]>powerMax)fail('invalid dynamic laser enable or power');
      armed=true;
    }else fail('command is not part of Studio’s generated XY dialect');
    lines.push(line);
  }
  if(!passed||lines.at(-1)!=='M5'||armed)throw new Error('A complete job must contain work moves and finish with M5.');
  return lines;
}

// A distinct, non-emitting motion path. No arbitrary commands, S words or
// laser-enable commands enter this stream, even at zero power.
export function outlineTraceCommands(rings,{width,height,maxFeed}={}){
  const w=limit(width,2000,'work width'),h=limit(height,2000,'work height');
  const feed=Math.min(600,limit(maxFeed,100000,'feed ceiling'));
  if(!Array.isArray(rings)||!rings.length)throw Error('No exterior outline to trace.');
  const result=['M5','G21','G90','G94'];
  let pointCount=0;
  for(const ring of rings){
    if(!Array.isArray(ring)||ring.length<4||((pointCount+=ring.length)>6000))throw Error('Outline is incomplete or too detailed for a motion preview.');
    const points=[];
    for(const {x,y} of ring){
      if(!Number.isFinite(x)||!Number.isFinite(y)||x<0||y<0||x>w||y>h)
        throw Error('The outline is outside the work area.');
      const xy=' X'+x.toFixed(3)+' Y'+(h-y).toFixed(3);
      if(points.at(-1)!==xy)points.push(xy);
    }
    if(points.length<4||points[0]!==points.at(-1))throw Error('The exterior outline is not closed.');
    result.push('G0'+points[0]);
    for(const point of points.slice(1))result.push('G1'+point+' F'+feed.toFixed(3));
  }
  result.push('M5');
  return result;
}

function readStatus(line){
  const match=statusLine.exec(line);
  if(!match)return null;
  const fields={};
  for(const field of (match[2]??'').split('|')){
    const colon=field.indexOf(':');
    if(colon<1)continue;
    const key=field.slice(0,colon),value=field.slice(colon+1);
    if(['MPos','WPos','WCO'].includes(key)){
      const parts=value.split(',');
      if(parts.length<2||parts.length>6||parts.some(part=>!/^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(part)))continue;
      const coords=parts.map(Number);
      if(coords.every(Number.isFinite))fields[key]=coords;
    }
  }
  if(!fields.MPos&&!fields.WPos&&!fields.WCO)return null;
  return {state:match[1],machinePosition:fields.MPos,workPosition:fields.WPos,workOffset:fields.WCO};
}

function webSerialTransport(port,serial){
  const reader=port.readable.getReader(),writer=port.writable.getWriter();
  const encode=new TextEncoder(),decode=new TextDecoder();
  let closed=false;
  let disconnected;
  return {
    write:data=>writer.write(encode.encode(data)),
    start(onData,onClose){
      disconnected=event=>{if(event.target===port||event.port===port)onClose(new Error('Serial device disconnected. Its motion and laser state cannot be verified.'));};
      serial.addEventListener?.('disconnect',disconnected);
      void (async()=>{
        try{
          for(;;){
            const {value,done}=await reader.read();
            if(done){if(!closed)onClose(new Error('Serial input closed. Verify the machine is safe.'));return;}
            if(value)onData(decode.decode(value,{stream:true}));
          }
        }catch(error){if(!closed)onClose(error);}
      })();
    },
    async close(){
      if(closed)return;
      closed=true;serial.removeEventListener?.('disconnect',disconnected);
      try{await reader.cancel();}catch{}
      try{reader.releaseLock();}catch{}
      try{await writer.abort();}catch{}
      try{writer.releaseLock();}catch{}
      try{await port.close();}catch{}
    }
  };
}

export function createMachine({onState=()=>{},serial=globalThis.navigator?.serial,timeout=DEFAULT_TIMEOUT,
  poll=150,idleTimeout=900000,transportFactory}={}){
  let state={status:'disconnected',transport:null,sent:0,total:0,controller:null,settings:null,message:''};
  let link=null,operation=null,waiter=null,readBuffer='',stopTask=null;
  const publish=patch=>{
    state={...state,...patch};
    try{onState(api.state);}catch{} // A UI observer cannot interrupt controller handling.
  };
  function parseLine(line){
    if(!line)return;
    const controller=readStatus(line);
    if(controller){
      const offset=controller.workOffset??state.controller?.workOffset;
      if(offset)controller.workOffset=offset;
      if(!controller.workPosition&&controller.machinePosition&&offset&&offset.length===controller.machinePosition.length)
        controller.workPosition=controller.machinePosition.map((p,i)=>p-offset[i]);
      publish({controller});
    }
    const fault=/^(?:ALARM:|error:)/i.test(line)?new Error('Controller reported '+line+'.'):null;
    if(fault){
      if(/^ALARM:/i.test(line))publish({controller:{...state.controller,state:'Alarm',alarm:line}});
      if(operation)operation.abort(fault);
      else if(!stopTask)publish({status:'error',message:fault.message});
    }else if(/^Grbl\s/i.test(line)&&operation?.kind==='run'){
      const error=new Error('The controller restarted during the job. No automatic resume.');
      if(waiter)waiter.reject(error);
      operation.abort(error);
    }else waiter?.accept(line,controller);
  }
  function incoming(session,chunk){
    if(session!==link)return;
    readBuffer+=chunk;
    const lines=readBuffer.split(/\r?\n/);readBuffer=lines.pop();
    if(readBuffer.length>25000){lost(session,new Error('Malformed serial response. Verify the machine is safe.'));return;}
    for(const text of lines)parseLine(text.trim());
  }
  function lost(session,error){
    if(session!==link)return;
    link=null;
    const fault=new Error('Connection lost. Machine state is unknown: '+error.message);
    operation?.abort(fault);waiter?.reject(fault);
    publish({status:'error',transport:null,settings:null,message:fault.message});
    void session.close().catch(()=>{});
  }
  function bounded(promise,limitMs,label){
    let timer;
    return Promise.race([promise,new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(new Error(label)),limitMs);
    })]).finally(()=>clearTimeout(timer));
  }
  // Writer completion and a matching new response must both happen. Install
  // the waiter first: fast USB adapters may reply before write() settles.
  async function exchange(session,data,match,signal){
    if(session!==link||signal?.aborted)throw signal?.reason??new Error('Controller is disconnected.');
    if(waiter)throw new Error('Already awaiting a controller response.');
    let listener,request;
    const response=new Promise((resolve,reject)=>{
      request={
        accept(line,controller){const result=match(line,controller);if(result!==undefined)resolve(result);},
        reject
      };
      waiter=request;
      listener=()=>reject(signal.reason);
      signal?.addEventListener('abort',listener,{once:true});
    });
    try{
      const [,value]=await bounded(Promise.all([Promise.resolve().then(()=>{
        if(session!==link||signal?.aborted)throw signal?.reason??new Error('Controller is disconnected.');
        return session.write(data);
      }),response]),timeout,data==='?'?'No valid controller status received.':'Timed out waiting for controller acknowledgment.');
      return value;
    }finally{
      if(waiter===request)waiter=null;
      signal?.removeEventListener('abort',listener);
    }
  }
  const query=(link,signal)=>exchange(link,'?',(_line,controller)=>controller??undefined,signal);
  async function acknowledged(session,line,signal,collect){
    await exchange(session,line+'\n',reply=>{
      if(/^ok$/i.test(reply))return true;
      collect?.(reply);
    },signal);
  }
  async function identity(session,signal){
    let version='',firmwareInfo=null;
    await acknowledged(session,'$I',signal,line=>{
      const match=/^\[VER:(1\.1[a-z0-9.]{0,40})(?::([^\]]*))?\]$/i.exec(line);
      if(!match)return;
      version=match[1];
      const info=match[2]?.trim();
      firmwareInfo=info&&/^[ -~]{1,120}$/.test(info)?info:null;
    });
    if(!version)throw new Error('This program requires a positively identified GRBL 1.1 controller.');
    const config=new Map(), seen=new Set();
    await acknowledged(session,'$$',signal,line=>{
      const match=/^\$(20|22|30|31|32|110|111|130|131)=(.*)$/.exec(line);
      if(!match)return;
      const [,key,raw]=match;
      const value=/^\d+(?:\.\d+)?$/.test(raw)?Number(raw):NaN;
      config.set(key,seen.has(key)?NaN:value);
      seen.add(key);
    });
    const bounded=(key,max)=>{
      const value=config.get(key);
      return Number.isFinite(value)&&value>0&&value<=max?value:null;
    };
    const flag=key=>{
      const value=config.get(key);
      return value===1?true:value===0?false:null;
    };
    const maxPower=bounded('30',1000000);
    if(config.get('32')!==1||maxPower===null||config.get('31')!==0)
      throw new Error('The controller must already report laser mode ($32=1), a positive $30, and $31=0. Studio does not change settings.');
    // These are firmware configuration values, not verified machine dimensions
    // or a guarantee of available travel from the operator's work origin.
    return {version,firmwareInfo,maxPower,minPower:0,laserMode:true,
      travelX:bounded('130',100000),travelY:bounded('131',100000),
      maxFeedX:bounded('110',100000),maxFeedY:bounded('111',100000),
      homingEnabled:flag('22'),softLimitsEnabled:flag('20')};
  }
  function begin(kind){const token=new AbortController();token.kind=kind;operation=token;return token;}
  function end(token){if(operation===token)operation=null;}
  function ensureIdle(controller){
    if(controller.state!=='Idle')throw new Error('Controller is '+controller.state+', not Idle. Check your machine; Studio will not unlock or start it.');
  }
  async function connect(kind){
    if(link||operation||stopTask)throw new Error('Disconnect the current machine first.');
    const token=begin('connect');
    publish({status:'connecting',transport:kind,settings:null,controller:null,sent:0,total:0,message:'Connecting…'});
    let session,port,serialOpened=false;
    try{
      if(transportFactory)session=await transportFactory(kind);
      else{
        if(!serial?.requestPort)throw new Error('Web Serial is unavailable. Use a supported browser in a secure context.');
        port=await serial.requestPort();
        if(token.signal.aborted)throw token.signal.reason;
        await port.open({baudRate:115200});serialOpened=true;
        session=webSerialTransport(port,serial);
      }
      if(token.signal.aborted)throw token.signal.reason;
      link=session;readBuffer='';
      session.start(chunk=>incoming(session,chunk),error=>lost(session,error));
      // Boards that reboot on USB open may need a little time to return
      // their initial status. Query again once; do not send a soft reset.
      let status;
      try{status=await query(session,token.signal);}
      catch(error){if(token.signal.aborted||/^Controller reported/.test(error.message))throw error;status=await query(session,token.signal);}
      ensureIdle(status);
      const settings=await identity(session,token.signal);
      ensureIdle(await query(session,token.signal));
      publish({status:'ready',settings,message:'Connected. Verify work zero, material, and all physical safety controls before starting.'});
      return api.state;
    }catch(error){
      if(link===session)link=null;
      if(session)await bounded(session.close(),timeout,'Timed out closing serial connection.').catch(()=>{});
      else if(serialOpened)await bounded(port.close(),timeout,'Timed out closing serial connection.').catch(()=>{});
      publish({status:'error',transport:null,settings:null,message:error.message||'Connection failed.'});
      throw error;
    }finally{end(token);}
  }
  async function halt(reason=cancelError()){
    if(stopTask)return stopTask;
    const session=link;
    if(!session){operation?.abort(reason);return false;}
    operation?.abort(reason);waiter?.reject(reason);
    publish({status:'stopping',message:'Sending feed hold and soft reset…'});
    stopTask=(async()=>{
      let delivered=true;
      for(const instruction of ['!','\x18']){
        try{await bounded(session.write(instruction),timeout,'Serial stop write timed out.');}
        catch{delivered=false;}
      }
      if(link===session)link=null;
      await bounded(session.close(),timeout,'Timed out closing serial connection.').catch(()=>{delivered=false;});
      publish({status:delivered?(reason.message.startsWith('Job canceled.')?'canceled':'error'):'error',
        transport:null,settings:null,message:delivered?reason.message:
          'Stop could not be verified. Use the physical emergency stop and confirm that the laser is off.'});
      return delivered;
    })();
    try{return await stopTask;}finally{stopTask=null;}
  }
  async function run(input,options,trace=false){
    if(state.status!=='ready'&&state.status!=='complete'||!link||operation||stopTask)
      throw new Error('Connect and verify an idle controller before starting a job.');
    const session=link,lines=trace?outlineTraceCommands(input,options):validateJob(input,options);
    if(options.maxPower>state.settings.maxPower)
      throw new Error('The selected S ceiling exceeds the controller’s reported $30.');
    const token=begin('run');
    let motionStarted=false;
    publish({status:'starting',sent:0,total:lines.length,message:'Checking controller and laser mode…'});
    try{
      ensureIdle(await query(session,token.signal));
      const settings=await identity(session,token.signal);
      if(options.maxPower>settings.maxPower)throw new Error('The selected S ceiling exceeds the controller’s current $30.');
      ensureIdle(await query(session,token.signal));
      publish({status:'running',settings,message:trace?'Tracing outline with the laser off…':'Sending generated job…'});
      for(const line of lines){
        motionStarted=true;
        await acknowledged(session,line,token.signal);
        publish({sent:state.sent+1});
      }
      publish({status:'finishing',message:'Commands acknowledged. Waiting for the controller to finish motion…'});
      const deadline=Date.now()+idleTimeout;
      do{
        const report=await query(session,token.signal);
        if(report.state==='Idle'){
          publish({status:'complete',message:trace?'Outline trace complete. Laser stayed off.':'Job complete. Controller reports Idle.'});
          return true;
        }
        if(report.state!=='Run')throw new Error('Unexpected controller status: '+report.state+'.');
        await delay(poll);
      }while(Date.now()<deadline&&!token.signal.aborted);
      throw token.signal.reason??new Error('Controller did not reach Idle in time.');
    }catch(error){
      if(stopTask)await stopTask;
      else if(session===link&&motionStarted)await halt(error);
      else if(session===link){
        const blocked=state.controller?.state!=='Idle';
        publish({status:blocked?'error':'ready',message:error.message});
      }
      throw error;
    }finally{end(token);}
  }
  const api={
    get state(){return structuredClone(state);},
    connectSerial:()=>connect('serial'),
    run:(input,options)=>run(input,options),
    traceOutline:(rings,options)=>run(rings,options,true),
    async cancel(){
      if(operation?.kind!=='run')return false;
      return halt();
    },
    async disconnect(){
      if(stopTask){await stopTask;return;}
      if(operation?.kind==='run'){await halt();return;}
      operation?.abort(new Error('Connection canceled.'));
      const session=link;link=null;
      if(session)await bounded(session.close(),timeout,'Timed out closing serial connection.').catch(error=>{
        publish({status:'error',transport:null,settings:null,message:error.message});throw error;
      });
      publish({status:'disconnected',transport:null,settings:null,controller:null,sent:0,total:0,message:''});
    }
  };
  return api;
}
