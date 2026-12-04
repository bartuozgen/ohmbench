import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {loadSymbol,parseSch} from './coreAdapter';
import {fit,screen} from './geometry';
import {instances} from './model';
import {buildScene} from './scene';

function example(name:string){
  const doc=parseSch(readFileSync('examples/'+name+'.sch','utf8'));
  const refs=new Set(instances(doc).map(r=>r.symbol));
  const lib=new Map([...refs].map(ref=>[ref,loadSymbol(ref,ref,readFileSync('symbols/'+ref,'utf8'))]));
  return {doc,lib};
}

it('fits the OTA at circuit scale and clears the floating palette',()=>{
  const {doc,lib}=example('two_stage_ota');
  const scene=buildScene(doc,lib),frame=scene.fitBox!;
  expect(scene.box!.right).toBeGreaterThan(frame.right+100);
  const view=fit(frame,880,480,46);
  expect(view.scale).toBeGreaterThan(fit(scene.box,880,480,46).scale);
  expect(screen(view,{x:frame.left,y:frame.top}).x).toBeGreaterThan(46);
  expect(screen(view,{x:frame.right,y:frame.bottom}).x).toBeLessThan(880);
});

it('keeps the common-source Analysis symbol and name inside a width-limited fit',()=>{
  const {doc,lib}=example('common_source');
  const scene=buildScene(doc,lib);
  const analysis=scene.items.find(({record})=>record.kind==='instance'&&record.props.includes('name=Analysis'))!;
  const view=fit(scene.fitBox,790,580,46);
  const corner=screen(view,{x:analysis.box.right,y:analysis.box.top});
  expect(corner.x).toBeLessThan(790);
  expect(corner.y).toBeGreaterThan(0);
});
