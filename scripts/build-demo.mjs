import {copyFile, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const out=join(root,'dist','demo');
const {version}=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const stamp='?v='+encodeURIComponent(version);
// Use an explicit allowlist to prevent desktop, backend, and transport code
// from being published if an unrelated file is added to the checkout.
const files=[
  'studio/index.html','studio/app.mjs','studio/io.mjs','studio/job.mjs','studio/raster-outline.mjs',
  'studio/text-outline.mjs','studio/fonts/sans.mjs','studio/fonts/serif.mjs','studio/fonts/mono.mjs','studio/fonts/LICENSE-Liberation.txt',
  'studio/model.mjs','studio/design-vectors.mjs','studio/vector-editor.mjs','studio/vector.mjs',
  'studio/rulers.mjs','studio/design-masks.mjs','studio/clip-geometry.mjs',
  'studio/studio.css','studio/design-vectors.css','studio/studio-illustration.svg',
  'studio/examples/ridge.svg','studio/examples/ridge-dawn.jpg'
];
await rm(out,{recursive:true,force:true});
for(const file of files){
  const target=join(out,file);
  await mkdir(dirname(target),{recursive:true});
  const source=join(root,file);
  if(file.endsWith('.mjs')){
    const code=await readFile(source,'utf8');
    await writeFile(target,code.replace(/(\bfrom\s*['"])(\.[^'"?]+\.mjs)(['"])/g,`$1$2${stamp}$3`));
  }else if(file==='studio/index.html'){
    const html=await readFile(source,'utf8');
    await writeFile(target,html.replace(/((?:src|href)=")(\.\/[^"?]+\.(?:mjs|css))(")/g,`$1$2${stamp}$3`));
  }else await copyFile(source,target);
}
await copyFile(join(root,'scripts','offline-machine.mjs'),join(out,'studio','machine.mjs'));
await writeFile(join(out,'studio','demo-config.mjs'),'export const DEMO=true;\n');
await writeFile(join(out,'.nojekyll'),'');
await writeFile(join(out,'index.html'),'<!doctype html><html lang="en"><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=./studio/"><title>Vec2Laser Studio Online Demo</title><a href="./studio/">Open the Vec2Laser Studio demo</a></html>\n');
console.log('Browser preview written to dist/demo');
