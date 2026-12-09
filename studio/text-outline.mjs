import sans from './fonts/sans.mjs';
import serif from './fonts/serif.mjs';
import mono from './fonts/mono.mjs';
import {parsePath,serializePath,MAX_PATH_SEGMENTS} from './vector.mjs';

const tables={'sans-serif':sans,serif,monospace:mono};
const glyphCache=new WeakMap();

// All consumers use the same closed contours, including counters in letters.
export function textOutline(node){
  const font=tables[node.font]??sans, lines=(node.text??'Text').normalize('NFC').split('\n').slice(0,40);
  if(lines.join('').length>240||lines.some(line=>[...line].some(c=>!Object.hasOwn(font.glyphs,c))))return null;
  let cache=glyphCache.get(font);if(!cache){cache=new Map();glyphCache.set(font,cache);}
  const lineHeight=node.h/Math.max(1,lines.length), result=[];
  const sy=-lineHeight*.78/font.size;
  for(const [i,line] of lines.entries()){
    const chars=[...line], advance=chars.reduce((acc,c)=>acc+font.glyphs[c][0],0);
    if(!advance)continue;
    const sx=node.w/advance, baseline=-node.h/2+lineHeight*(i+.79);
    let at=-node.w/2;
    for(const ch of chars){
      const [width,d]=font.glyphs[ch];
      if(d){
        if(!cache.has(ch))cache.set(ch,parsePath(d));
        if(result.length+cache.get(ch).length>MAX_PATH_SEGMENTS)return null;
        result.push(...cache.get(ch).map(({type,values})=>({type,values:values.map((v,j)=>Math.round((j%2?baseline+v*sy:at+v*sx)*1e5)/1e5)})));
      }
      at+=width*sx;
    }
  }
  return result.length?serializePath(result):'';
}
