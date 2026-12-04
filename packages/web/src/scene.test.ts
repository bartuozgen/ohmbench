import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {loadSymbol,parseSch} from './coreAdapter';
import {annotationFont,bounds,fit,orient,overlaps,placeLabel,screen,world} from './geometry';
import {instances} from './model';
import {buildScene,readable} from './scene';

function example(name:string){
  const doc=parseSch(readFileSync('examples/'+name+'.sch','utf8'));
  const refs=new Set(instances(doc).map(r=>r.symbol));
  const lib=new Map([...refs].map(ref=>[ref,loadSymbol(ref,ref,readFileSync('symbols/'+ref,'utf8'))]));
  return {doc,lib};
}

it('fits the OTA at circuit scale and clears the floating palette',()=>{
  const {doc,lib}=example('two_stage_ota');
  const scene=buildScene(doc,lib),frame=scene.fitBox!;
  expect(scene.box!.bottom).toBeGreaterThan(frame.bottom+100);
  const view=fit(frame,800,470,46);
  expect(view.scale).toBeGreaterThan(fit(scene.box,800,470,46).scale);
  expect(screen(view,{x:frame.left,y:frame.top}).x).toBeGreaterThan(46);
  expect(screen(view,{x:frame.right,y:frame.bottom}).x).toBeLessThan(800);
});

it.each(['two_stage_ota','diff_pair_tb'])('fits %s with legible nonoverlapping MOS annotations',name=>{
  const {doc,lib}=example(name);
  const scene=buildScene(doc,lib),viewport={x:800,y:470},left=46;
  const view=fit(scene.fitBox,viewport.x,viewport.y,left);
  const font=annotationFont(view.scale);
  expect(font).toBeGreaterThanOrEqual(8);
  const size=font!/view.scale;
  const extent=bounds(world(view,{x:0,y:0}),world(view,viewport));
  const occupied=scene.items.map(item=>item.box);
  occupied.push(bounds(world(view,{x:0,y:0}),world(view,{x:left,y:300})));
  const transistors=scene.items.filter(({record:r})=>r.kind==='instance'&&/^[np]mos$/.test(lib.get(r.symbol)?.type??''));
  expect(transistors.length).toBeGreaterThanOrEqual(2);
  for(const {box} of transistors){
    // Allow nine ems for the current label and its padding.
    const label=placeLabel(box,size*9,size*1.4,extent,occupied,Math.max(6/view.scale,6));
    expect(label).toBeDefined();
    expect(occupied.some(existing=>overlaps(existing,label!))).toBe(false);
    occupied.push(label!);
  }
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

it('keeps symbol texts readable for every rotation and mirroring',()=>{
  for(const rot of [0,1,2,3])for(const flip of [0,1])for(const textRot of [0,1,2,3])for(const textFlip of [0,1]){
    const text={rot:textRot,flip:textFlip},parent={rot,flip},{mirror,upsideDown}=readable(text,parent);
    const s=upsideDown?-1:1;
    const turn=(x:number,y:number)=>orient(orient({x:mirror?-s*x:s*x,y:s*y},textRot,textFlip),rot,flip);
    const along=turn(1,0),down=turn(0,1);
    expect(along.x*down.y-along.y*down.x).toBe(1);
    expect(along.x).toBeGreaterThanOrEqual(0);
  }
});
