// The hosted interface has no hardware transport. Preview is provided by the
// shared artwork planner; this boundary never pretends that a machine is attached.
export function createMachine(){
  const state=Object.freeze({status:'disconnected',transport:null,settings:null,controller:null,sent:0,total:0});
  const unavailable=async()=>{throw Error('Connect your machine in the desktop app to perform machine operations.');};
  return {state,connectSerial:unavailable,run:unavailable,cancel:unavailable,disconnect:unavailable};
}
