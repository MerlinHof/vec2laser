import test from 'node:test';
import assert from 'node:assert/strict';
import {blank,duplicate,normalizeProject} from './model.mjs';
import {maskCandidate,makeDesignMask,releaseDesignMask,renderDesignClip,hasDesignMasks,maskContent} from './design-masks.mjs';

const rect={id:'a',name:'Artwork',type:'rect',x:10,y:15,w:8,h:6};
const mask={id:'b',name:'Window',type:'ellipse',x:12,y:14,w:5,h:3,angle:30};

test('frontmost shape becomes persistent stencil, independent of selection and child order',()=>{
  const doc=blank();
  doc.items.push(rect,mask);
  assert.equal(maskCandidate(doc.items,['b','a']),mask);
  assert.equal(maskCandidate([rect,{...mask,type:'line'}],['a','b']),null);
  const [id]=makeDesignMask(doc,['b','a']);
  const group=doc.items[0];
  assert.equal(group.id,id);
  assert.equal(group.clipSource,'b');
  assert.deepEqual(maskContent(group).map(n=>n.id),['a']);
  group.children.reverse();
  assert.equal(normalizeProject(doc).items[0].clipSource,'b');
  assert.equal(hasDesignMasks(doc.items),true);
  assert.equal(hasDesignMasks([{children:doc.items}]),true);
  releaseDesignMask(doc,[id]);
  assert.equal(hasDesignMasks(doc.items),false);
  assert.equal(maskContent(group).length,2);
});
test('copying a mask remaps its stencil ID; missing stencils are rejected on load',()=>{
  const doc=blank(); doc.items.push(rect,mask);
  const ids=makeDesignMask(doc,['a','b']);
  const copied=duplicate(doc,ids);
  assert.equal(doc.items[1].id,copied[0]);
  assert.notEqual(doc.items[1].clipSource,'b');
  assert.equal(doc.items[1].clipSource,doc.items[1].children[1].id);
  assert.equal(normalizeProject(doc).items[1].clipSource,doc.items[1].children[1].id);
  doc.items[1].clipSource='missing';
  assert.throws(()=>normalizeProject(doc),/Invalid design mask shape/);
});
test('mask paint uses SVG clipPath in local millimetres and hidden stencil clips everything',()=>{
  const svg=(tag,attrs={})=>({tag,attrs,children:[],append(...children){this.children.push(...children);},setAttribute(key,value){this.attrs[key]=value;}});
  const group={clipSource:'b',children:[rect,mask]}, root=svg('g');
  const body=renderDesignClip(root,group,svg);
  const [defs,content]=root.children,[clip]=defs.children,[curr]=clip.children;
  assert.equal(body,content);
  assert.equal(clip.tag,'clipPath');
  assert.equal(content.attrs['clip-path'],'url(#'+clip.attrs.id+')');
  assert.equal(curr.tag,'ellipse');
  assert.equal(curr.attrs.rx,2.5);
  assert.equal(curr.attrs.ry,1.5);
  assert.match(curr.attrs.transform,/ 12 14\)$/);
  const hidden=svg('g');
  renderDesignClip(hidden,{...group,children:[rect,{...mask,hidden:true}]},svg);
  assert.equal(hidden.children[0].children[0].children.length,0);
});
