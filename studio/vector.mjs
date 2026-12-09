// SVG path editing uses explicit absolute segments so handles never depend on
// implicit commands or reflected control points.
export const MAX_PATH_SEGMENTS = 12000;
const counts = Object.freeze({M:2,L:2,H:1,V:1,C:6,S:4,Q:4,T:2,A:7,Z:0});
const editableCounts = Object.freeze({M:2,L:2,C:6,Q:4,A:7,Z:0});
const numberToken = /[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
const whitespace = /[ \t\r\n]/;
const commandToken = /^[MmLlHhVvCcSsQqTtAaZz]$/;

export function parsePath(d) {
  if(typeof d!=='string'||d.length>1_000_000)throw Error('Invalid or excessively large SVG path.');
  const result=[];
  // Each call owns its lexical cursor (including the sticky regexp).
  const number=new RegExp(numberToken);
  let i=0, command='', x=0, y=0, startX=0, startY=0;
  let previous=null;
  function ws(){while(i<d.length&&whitespace.test(d[i]))i++;}
  function separator(allowComma){
    ws();
    if(allowComma&&d[i]===','){i++;ws();}
  }
  function value(flag,allowComma,nonnegative){
    separator(allowComma);
    if(flag){
      if(d[i]!=='0'&&d[i]!=='1')throw Error('SVG arc flags must be 0 or 1.');
      return +d[i++];
    }
    number.lastIndex=i;
    const match=number.exec(d);
    if(!match)throw Error('Missing or invalid SVG path coordinate.');
    i=number.lastIndex;
    const v=Number(match[0]);
    if(!Number.isFinite(v)||(nonnegative&&v<0))throw Error('Invalid SVG path coordinate or radius.');
    return v;
  }
  while(true){
    ws();
    if(i===d.length)break;
    const explicit=commandToken.test(d[i]);
    if(explicit)command=d[i++];
    if(!command)throw Error('Expected an SVG path command.');
    const input=command.toUpperCase();
    if(!result.length&&input!=='M')throw Error('SVG paths must start with a move.');
    if(result.length>=MAX_PATH_SEGMENTS)throw Error('SVG path has too many segments to edit.');
    const relative=command!==input;
    const absX=v=>relative?x+v:v;
    const absY=v=>relative?y+v:v;
    const xy=(v,ix)=>[absX(v[ix]),absY(v[ix+1])];
    const raw=Array.from({length:counts[input]},(_,j)=>value(input==='A'&&(j===3||j===4),j>0||!explicit,input==='A'&&j<2));
    let segment;
    if(input==='Z'){
      segment={type:'Z',values:[]}; x=startX;y=startY;command='';
    }else if(input==='M'){
      segment={type:'M',values:xy(raw,0)}; [x,y]=segment.values;startX=x;startY=y;
      command=relative?'l':'L';
    }else{
      switch(input){
        case 'L':segment={type:'L',values:xy(raw,0)};break;
        case 'H':segment={type:'L',values:[absX(raw[0]),y]};break;
        case 'V':segment={type:'L',values:[x,absY(raw[0])]};break;
        case 'C':segment={type:'C',values:[...xy(raw,0),...xy(raw,2),...xy(raw,4)]};break;
        case 'S':{
          const control=previous?.type==='C'?[2*x-previous.values[2],2*y-previous.values[3]]:[x,y];
          segment={type:'C',values:[...control,...xy(raw,0),...xy(raw,2)]};break;
        }
        case 'Q':segment={type:'Q',values:[...xy(raw,0),...xy(raw,2)]};break;
        case 'T':{
          const control=previous?.type==='Q'?[2*x-previous.values[0],2*y-previous.values[1]]:[x,y];
          segment={type:'Q',values:[...control,...xy(raw,0)]};break;
        }
        case 'A':segment={type:'A',values:[...raw.slice(0,5),...xy(raw,5)]};break;
      }
      [x,y]=segment.values.slice(-2);
    }
    if(!segment.values.every(Number.isFinite))throw Error('SVG path coordinate overflow.');
    result.push(segment);previous=segment;
  }
  return result;
}

export function serializePath(commands) {
  if(!Array.isArray(commands)||commands.length>MAX_PATH_SEGMENTS||commands.length&&commands[0]?.type!=='M')throw Error('Invalid editable path.');
  return commands.map(({type,values})=>{
    if(!Object.hasOwn(editableCounts,type)||!Array.isArray(values)||values.length!==editableCounts[type]||!values.every(Number.isFinite))throw Error('Invalid editable path segment.');
    if(type==='A'&&(values[0]<0||values[1]<0||![0,1].includes(values[3])||![0,1].includes(values[4])))throw Error('Invalid editable arc parameters.');
    return type+(values.length?' '+values.join(' '):'');
  }).join(' ');
}

// Break a path into open strokes while retaining all Bezier and arc controls.
export function individualSegments(commands,limit=96) {
  let prev=null,start=null;
  const strokes=[];
  for(const command of commands){
    const {type,values}=command;
    if(type==='M'){prev=values;start=values;continue;}
    if(!prev)throw Error('A segment must start at an anchor.');
    const end=type==='Z'?start:values.slice(-2);
    if(type!=='Z'||end.some((v,i)=>v!==prev[i]))
      strokes.push([{type:'M',values:prev},type==='Z'?{type:'L',values:end}:command]);
    prev=end;
    if(strokes.length>limit)throw Error('Separate no more than 96 strokes at once.');
  }
  return strokes;
}

export function pathHandles(commands) {
  const handles=[];
  commands.forEach(({type,values},index)=>{
    if(type==='Z')return;
    const last=values.length-2;
    const positions=type==='C'?[0,2,last]:type==='Q'?[0,last]:[last];
    for(const point of positions)handles.push({index,point,x:values[point],y:values[point+1],kind:point===last?'anchor':'control'});
  });
  return handles;
}

export function roundedRectPath(x,y,width,height,radius,smoothing=0) {
  if(![x,y,width,height,radius,smoothing].every(Number.isFinite)||width<=0||height<=0)throw Error('Invalid rectangle geometry.');
  const r=Math.max(0,Math.min(radius,width/2,height/2));
  const b=y+height,e=x+width;
  if(!r)return `M ${x} ${y} H ${e} V ${b} H ${x} Z`;
  // Cubic fitted to the diagonal of a bounded superellipse quadrant.
  // At zero it matches the standard quarter-circle Bézier approximation.
  const exponent=2+2*Math.max(0,Math.min(1,smoothing));
  const h=r*(2**(-1/exponent)-0.5)*8/3;
  return `M ${x+r} ${y} H ${e-r}
C ${e-r+h} ${y} ${e} ${y+r-h} ${e} ${y+r} V ${b-r}
C ${e} ${b-r+h} ${e-r+h} ${b} ${e-r} ${b} H ${x+r}
C ${x+r-h} ${b} ${x} ${b-r+h} ${x} ${b-r} V ${y+r}
C ${x} ${y+r-h} ${x+r-h} ${y} ${x+r} ${y} Z`;
}

// Round only straight-to-straight corners. Scale the trim on short edges so
// adjacent corners never consume or reverse the connecting segment.
export function straightCornerIndexes(commands){
  const found=[];let indices=[];
  function flush(close){
    if(close&&indices.length>1){
      const a=commands[indices[0]].values,b=commands[indices.at(-1)].values;
      if(Math.hypot(a[0]-b[0],a[1]-b[1])<1e-8)indices.pop();
    }
    const n=indices.length;
    for(const [i,index] of indices.entries()){
      if(n<3||(!close&&(i===0||i===n-1)))continue;
      const p=commands[index].values,a=commands[indices[(i+n-1)%n]].values,b=commands[indices[(i+1)%n]].values;
      const da=Math.hypot(a[0]-p[0],a[1]-p[1]),db=Math.hypot(b[0]-p[0],b[1]-p[1]);
      if(da<1e-8||db<1e-8)continue;
      const cos=((a[0]-p[0])*(b[0]-p[0])+(a[1]-p[1])*(b[1]-p[1]))/(da*db);
      if(Math.abs(cos)<.99999)found.push(index);
    }
    indices=[];
  }
  if(!commands?.every(c=>['M','L','Z'].includes(c.type)))return found;
  for(const [index,c] of commands.entries()){
    if(c.type==='M')flush(false);
    if(c.type==='Z')flush(true);else indices.push(index);
  }
  flush(false);return found;
}

export function roundPolyline(commands,radius,smoothing=0,radiusAt=null){
  if(!Number.isFinite(radius)||radius<0||(!radiusAt&&radius===0))throw Error('Enter a positive corner radius.');
  if(!commands.length||commands.some(c=>!['M','L','Z'].includes(c.type)))throw Error('Select a path made of straight segments to round its corners.');
  const result=[];
  let points=[],indices=[],count=0;
  const lerp=(a,b,t)=>a.map((v,i)=>v+(b[i]-v)*t);
  const length=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  function flush(close){
    if(close&&points.length>1&&length(points[0],points.at(-1))<1e-8){points.pop();indices.pop();}
    const n=points.length;if(!n)return;
    const corners=points.map((p,i)=>{
      if(n<3||!close&&(i===0||i===n-1))return null;
      const a=points[(i+n-1)%n],b=points[(i+1)%n],da=length(p,a),db=length(p,b);
      if(da<1e-8||db<1e-8)return null;
      const cos=((a[0]-p[0])*(b[0]-p[0])+(a[1]-p[1])*(b[1]-p[1]))/(da*db);
      if(Math.abs(cos)>=.99999)return null;
      const angle=Math.acos(Math.max(-1,Math.min(1,cos)));
      const requested=radiusAt?.(indices[i])??radius;
      if(!(requested>0))return null;
      const trim=Math.min(requested/Math.tan(angle/2),da*.499,db*.499);
      const entry=lerp(p,a,trim/da),exit=lerp(p,b,trim/db);
      return {entry,exit,control:Math.min(.92,Math.tan((Math.PI-angle)/4)*4/3*Math.tan(angle/2)+.18*smoothing)};
    });
    let cursor;
    const emit=(type,values)=>{result.push({type,values});cursor=values.slice(-2);};
    emit('M',corners[0]?.entry??points[0]);
    for(let i=0;i<n;i++){
      const p=points[i],c=corners[i],entry=c?.entry??p;
      if(length(cursor,entry)>1e-8)emit('L',entry);
      if(c){
        const t=c.control;
        emit('C',[...lerp(c.entry,p,t),...lerp(c.exit,p,t),...c.exit]);count++;
      }
    }
    if(close)result.push({type:'Z',values:[]});
    points=[];indices=[];
  }
  for(const [index,c] of commands.entries()){
    if(c.type==='M')flush(false);
    if(c.type==='Z')flush(true);else{points.push(c.values);indices.push(index);}
  }
  flush(false);
  if(!count)throw Error('No eligible corners were found.');
  return result;
}
