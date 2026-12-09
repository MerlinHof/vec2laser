const svgNS='http://www.w3.org/2000/svg';
const rulerSize=24;

export function canvasViewBox(width,height,boardW,boardH,rail,zoom=1,panX=0,panY=0){
  const scale=Math.min(Math.max(80,width-rail-72)/boardW,Math.max(80,height-112)/boardH)*zoom;
  const w=Math.max(1,width)/scale,h=Math.max(1,height)/scale;
  return [(boardW-w)/2-rail/(2*scale)+panX,(boardH-h)/2+panY,w,h];
}

// Zoom changes only tick density, never the document coordinate of a tick.
export function rulerTicks(minPx,maxPx,zeroPx,pxPerMM,minLabelPx=66){
  if(!(maxPx>minPx)||!(pxPerMM>0)||![minPx,maxPx,zeroPx,pxPerMM].every(Number.isFinite))return [];
  const ideal=minLabelPx/pxPerMM;
  const order=10**Math.floor(Math.log10(ideal));
  const major=[1,2,5,10].find(n=>n*order>=ideal)*order;
  const divisions=major/5*pxPerMM>=7?5:2;
  const step=major/divisions,digits=Math.min(12,Math.max(0,-Math.floor(Math.log10(major))));
  const from=Math.ceil((minPx-zeroPx)/(step*pxPerMM)-1e-8);
  const to=Math.floor((maxPx-zeroPx)/(step*pxPerMM)+1e-8);
  if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||to-from>4096)return [];
  return Array.from({length:Math.max(0,to-from+1)},(_,i)=>{
    const tick=from+i,mm=tick*step;
    return {px:zeroPx+mm*pxPerMM,mm,label:tick%divisions===0?Number(mm.toFixed(digits)).toString():null};
  });
}
export function makeRulers(stage){
  const svg=(tag,attrs={},label)=>{
    const el=document.createElementNS(svgNS,tag);
    for(const [key,value] of Object.entries(attrs))el.setAttribute(key,value);
    if(label!==undefined)el.textContent=label;
    return el;
  };
  const host=svg('svg',{class:'canvas-rulers','aria-hidden':'true'});
  stage.after(host);
  let rendered='';
  return (width,height,rail)=>{
    const m=stage.getScreenCTM();
    if(!m||width<1||height<1)return;
    const rect=stage.getBoundingClientRect(),x0=m.e-rect.left,y0=m.f-rect.top;
    const left=rail===0?0:Math.min(rail,width-rulerSize);
    if(left<0||width<=left+rulerSize||height<=rulerSize)return;
    const key=[width,height,left,x0,y0,m.a,m.d].join(',');
    if(rendered===key)return;
    rendered=key;host.setAttribute('viewBox',`0 0 ${width} ${height}`);
    const s=rulerSize,labels=[svg('text',{x:left+s/2,y:14,'text-anchor':'middle',class:'ruler-units'},'mm')];
    let ticks='',zeros='';
    const add=(axis,majorSpace,min,max,zero,scale)=>{
      for(const {px,label,mm} of rulerTicks(min,max,zero,scale,majorSpace)){
        const len=mm===0?10:label===null?4:8;
        if(mm===0)zeros+=axis==='x'?`M${px} ${s}v-${len}`:`M${left+s} ${px}h-${len}`;
        ticks+=axis==='x'?`M${px} ${s}v-${len}`:`M${left+s} ${px}h-${len}`;
        if(label===null||(mm!==0&&(px<min+17||px>max-14)))continue;
        labels.push(axis==='x'?svg('text',{x:px,y:12,'text-anchor':'middle'},label):
          svg('text',{transform:`translate(${left+12} ${px}) rotate(-90)`,'text-anchor':'middle'},label));
      }
    };
    add('x',72,left+s,width,x0,m.a);
    add('y',68,s,height,y0,m.d);
    host.replaceChildren(
      svg('path',{class:'ruler-fill',d:`M${left} 0H${width}V${s}H${left+s}V${height}H${left}Z`}),
      svg('path',{class:'ruler-track',d:`M${width} ${s}H${left+s}V${height}M${left+s} 0V${s}H${left}`}),
      svg('path',{class:'ruler-ticks',d:ticks}),
      svg('path',{class:'ruler-zero',d:zeros}),
      ...labels
    );
  };
}
