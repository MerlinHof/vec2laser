import sans from './fonts/sans.mjs';
import serif from './fonts/serif.mjs';
import mono from './fonts/mono.mjs';
import {parsePath,serializePath,individualSegments,MAX_PATH_SEGMENTS} from './vector.mjs';

const tables={'sans-serif':sans,serif,monospace:mono};
const glyphCache=new WeakMap();

// All consumers use the same closed contours, including counters in letters.
const layouts=new WeakMap();
export function naturalTextWidth(text,fontName,height){
  const font=tables[fontName]??sans, lines=text.normalize('NFC').split('\n').slice(0,40);
  if(lines.some(line=>[...line].some(c=>!Object.hasOwn(font.glyphs,c))))return null;
  let max=0;
  for(const line of lines)max=Math.max(max,[...line].reduce((n,c)=>n+font.glyphs[c][0],0));
  return max?height*.78*max/(font.size*lines.length):null;
}
export function textGlyphs(node){
  const key=JSON.stringify([node.text,node.font,node.w,node.h,node.textFit]);
  const old=layouts.get(node);if(old?.key===key)return old.glyphs;
  const font=tables[node.font]??sans, lines=(node.text??'Text').normalize('NFC').split('\n').slice(0,40);
  if(lines.join('').length>240||lines.some(line=>[...line].some(c=>!Object.hasOwn(font.glyphs,c))))return null;
  let cache=glyphCache.get(font);if(!cache){cache=new Map();glyphCache.set(font,cache);}
  const lineHeight=node.h/Math.max(1,lines.length), result=[];let count=0;
  const sy=-lineHeight*.78/font.size;
  const natural=node.textFit?naturalTextWidth(node.text??'Text',node.font,node.h):null;
  for(const [i,line] of lines.entries()){
    const chars=[...line], advance=chars.reduce((acc,c)=>acc+font.glyphs[c][0],0);
    if(!advance)continue;
    const sx=natural?Math.min(-sy,node.w/natural*(-sy)):node.w/advance, baseline=-node.h/2+lineHeight*(i+.79);
    let at=-advance*sx/2;
    for(const [j,ch] of chars.entries()){
      const [width,d]=font.glyphs[ch];
      if(d){
        if(!cache.has(ch))cache.set(ch,parsePath(d));
        if((count+=cache.get(ch).length)>MAX_PATH_SEGMENTS)return null;
        const commands=cache.get(ch).map(({type,values})=>({type,values:values.map((v,j)=>Math.round((j%2?baseline+v*sy:at+v*sx)*1e5)/1e5)}));
        result.push({key:i+"."+j,char:ch,commands,d:serializePath(commands)});
      }
      at+=width*sx;
    }
  }
  layouts.set(node,{key,glyphs:result});return result;
}

export function textOutline(node){const glyphs=textGlyphs(node);return glyphs?glyphs.map(g=>g.d).join(' '):null;}

// Stable letter and segment keys do not depend on transforms or canvas zoom.
export function glyphStrokes(g){return individualSegments(g.commands,MAX_PATH_SEGMENTS).map((cmd,i)=>({key:g.key+'.'+i,d:serializePath(cmd)}));}
export function glyphJob(node,g){
  const mods=node.textOperations??{},mode=mods[g.key]??node.mode;
  const strokes=glyphStrokes(g);
  if(!strokes.some(s=>Object.hasOwn(mods,s.key)))return [{key:g.key,d:g.d,mode}];
  return strokes.map(({key,d})=>{const assigned=mods[key]??mode;return {key,d,mode:assigned==='engrave'?'mark':assigned};});
}
