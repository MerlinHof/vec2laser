// The public demo bundles this in place of studio/machine.mjs. There is
// deliberately no transport or browser hardware API in this module.
export function createMachine({onState=()=>{}}={}){
  const settings=Object.freeze({laserMode:true,maxPower:1000,minPower:0});
  let state={status:'disconnected',transport:null,settings:null,controller:null,sent:0,total:0,message:'Simulator ready to connect'};
  let token=0;
  function publish(values){state=Object.freeze({...state,...values});onState(state);}
  return {
    get state(){return state;},
    async connectSerial(){throw new Error('Laser connections are unavailable in the online demo.');},
    async connectSimulator(){
      publish({status:'ready',transport:'simulator',settings,controller:{state:'Idle'},sent:0,total:0,message:'Simulator connected. No hardware connected.'});
    },
    async disconnect(){
      ++token;
      publish({status:'disconnected',transport:null,settings:null,controller:null,sent:0,total:0,message:'Simulator disconnected'});
    },
    async cancel(){
      ++token;
      publish({status:'ready',controller:{state:'Idle'},message:'Simulation cancelled'});
    },
    async run(gcode){
      if(state.transport!=='simulator'||!['ready','complete'].includes(state.status))throw new Error('Connect the simulator first.');
      if(typeof gcode!=='string'||!gcode.trim())throw new Error('Generate a toolpath first.');
      const current=++token,total=gcode.trim().split('\n').length;
      publish({status:'running',controller:{state:'Run'},total,sent:0,message:'Simulating toolpath…'});
      for(let elapsed=1;elapsed<=10;elapsed++){
        await new Promise(resolve=>setTimeout(resolve,70));
        if(token!==current)return;
        publish({sent:Math.round(total*elapsed/10)});
      }
      publish({status:'complete',controller:{state:'Idle'},message:'Simulation complete. No hardware was used.'});
    }
  };
}
