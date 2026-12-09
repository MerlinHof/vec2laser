import {group,nodeMatrix,uid} from './model.mjs';
import {roundedRectPath} from './vector.mjs';

export const DESIGN_MASK_NOTICE='This project uses a design mask. Export SVG or PNG from Design Studio, or remove the mask before preparing a job.';
export const isMaskShape=n=>!!n&&!n.hidden&&n.opacity!==0&&['rect','rectangle','ellipse','circle'].includes(n.type);
export const hasDesignMasks=items=>items.some(n=>!!n.clipSource||!!n.children&&hasDesignMasks(n.children));
export const maskContent=n=>n.clipSource?n.children.filter(c=>c.id!==n.clipSource):n.children;

export function maskCandidate(items,ids){
  const selection=items.filter(n=>ids.includes(n.id));
  const top=selection.at(-1);
  return selection.length>=2&&isMaskShape(top)?top:null;
}

export function makeDesignMask(scope,ids){
  const shape=maskCandidate(scope.items,ids);
  if(!shape)return ids;
  const [id]=group(scope,ids);
  const clip=scope.items.find(n=>n.id===id);
  clip.name='Mask group';
  clip.clipSource=shape.id;
  return [id];
}

export function releaseDesignMask(scope,ids){
  for(const n of scope.items)if(ids.includes(n.id)&&n.clipSource)delete n.clipSource;
  return ids;
}

export function renderDesignClip(container,node,svg){
  if(!node.clipSource)return container;
  const body=svg('g'),source=node.children.find(c=>c.id===node.clipSource);
  const id='art-clip-'+uid(),path=svg('clipPath',{id,clipPathUnits:'userSpaceOnUse'});
  if(isMaskShape(source)){
    const {w,h,type}=source;
    const transform='matrix('+nodeMatrix(source).join(' ')+')';
    const stencil=type==='rect'||type==='rectangle'
      ?svg('path',{transform,d:roundedRectPath(-w/2,-h/2,w,h,source.rx??2,source.cornerSmoothing??0)})
      :svg('ellipse',{transform,rx:w/2,ry:h/2});
    path.append(stencil);
  }
  body.setAttribute('clip-path','url(#'+id+')');
  const defs=svg('defs');defs.append(path);container.append(defs,body);
  return body;
}
