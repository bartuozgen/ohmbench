import {readFileSync} from 'node:fs';
import {describe,expect,it} from 'vitest';
import {applyOps,connect,loadSymbol,parseSch,writeSch} from './coreAdapter';
import {instances,move,paste,makeSymbol,nameOf,copyRecords,transformSelection} from './model';
import {checkSpec,inspectEnvironment,setParameter} from './environment';
import {attrs} from './attrs';
const text=readFileSync(new URL('../../../examples/rc_lowpass.sch',import.meta.url),'utf8'),doc=parseSch(text);
const lib=new Map([...new Set(instances(doc).map(r=>r.symbol))].map(ref=>[ref,loadSymbol(ref,ref,readFileSync(new URL('../../../symbols/'+ref,import.meta.url),'utf8'))]));
const resistor=instances(doc).find(r=>nameOf(r)==='R1')!;
const resolve=(ref:string)=>lib.get(ref)??null;
describe('RC low-pass file',()=>{
  it('opens byte-identically, resolves pins and follows wires on a move',()=>{
    expect(writeSch(doc)).toBe(text);const net=connect(doc,resolve);
    expect(net.nets.some(n=>n.name==='out')).toBe(true);
    const moved=move(doc,[resistor.id],{x:20,y:10},lib);
    expect(moved.records.filter((r,i)=>r.kind==='wire'&&r!==doc.records[i])).toHaveLength(2);
    expect(writeSch(doc)).toBe(text);
  });
  it('preserves unique instance names through duplicate and a grouped proposal',()=>{
    const copy=paste(doc,[resistor]);expect(instances(copy.doc).map(nameOf)).toContain('R2');
    const after=applyOps(doc,[{op:'set_prop',instance:'R1',key:'value',value:'20k'},{op:'set_prop',instance:'C1',key:'value',value:'2n'}],resolve,'rc_lowpass.sch');
    expect(after.records.filter((r,i)=>r!==doc.records[i])).toHaveLength(2);
    expect(writeSch(doc)).toBe(text);
    expect(writeSch(after)).toContain('value=20k');
  });
  it('recognizes control-language AC and measures from the actual example',()=>{
    const env=inspectEnvironment(doc);
    expect(env.states[0]).toMatchObject({type:'ac',enabled:true,control:true,args:'dec 100 10 10Meg'});
    expect(env.outputs[0]).toMatchObject({name:'corner',analysis:'ac'});
  });
});
it('creates a compatible subcircuit symbol with pin directions and labels',()=>{
  const source=parseSch('C {devices/ipin.sym} 10 10 0 0 {name=p1 lab=in}\nC {devices/opin.sym} 20 10 0 0 {name=p2 lab=out}\n');
  const sym=loadSymbol('cell.sym','cell.sym',writeSch(makeSymbol(source,new Map())));
  expect(sym.type).toBe('subcircuit');expect(sym.pins.map(p=>[p.name,p.dir])).toEqual([['in','in'],['out','out']]);
});
it('updates individual parameters without damaging nearby expressions',()=>{
  const line='.param C=1p CL={2 * C} R=2k';
  expect(setParameter(line,'C','3p')).toBe('.param C=3p CL={2 * C} R=2k');
  expect(attrs(resistor.props).value).toBe('10k');
});
it.each([['< 1',0,'Pass'],['> 1',0,'Fail'],['<= 1',1,'Pass'],['> junk',1,'—'],['= 1',undefined,'—']] as const)('evaluates spec %s at %s', (spec,value,expected)=>expect(checkSpec(spec,value)).toBe(expected));

it('maps streamed proposal IDs back to edited records',async()=>{
  const {mapEditIds}=await import('./model');
  const table=new Map([['r12','local-wire'],['r13','local-device']]);
  expect(mapEditIds([{op:'move',ids:['r12'],dx:10,dy:0},{op:'set_prop',instance:'r13',key:'w',value:'1u'}],table)).toEqual([{op:'move',ids:['local-wire'],dx:10,dy:0},{op:'set_prop',instance:'local-device',key:'w',value:'1u'}]);
});
it('preserves mixed drawing selections through a full turn and a double reflection',async()=>{
  const {transformSelection}=await import('./model');
  const doc=parseSch('L 4 0 -10 10 20 {}\nA 4 -30 5 20 30 120 {}\nP 4 3 0 0 10 0 10 20 {}\n');
  const ids=doc.records.map(r=>r.id);
  const flipped=transformSelection(transformSelection(doc,ids,'Flip'),ids,'Flip');
  expect(writeSch(flipped)).toBe(writeSch(doc));
  const turned=Array.from({length:4}).reduce<ReturnType<typeof parseSch>>(d=>transformSelection(d,ids,'Rotate'),doc);
  expect(turned.records.map(r=>r.kind==='arc'?((r.start%360)+360)%360:r.raw)).toEqual(doc.records.map(r=>r.kind==='arc'?r.start:r.raw));
});
it('keeps every common-source pin on the same net when M1 moves across a tapped wire',()=>{
  const doc=parseSch(readFileSync('examples/common_source.sch','utf8'));
  const lib=new Map(instances(doc).map(r=>[r.symbol,loadSymbol(r.symbol,r.symbol,readFileSync('symbols/'+r.symbol,'utf8'))]));
  const resolve=(ref:string)=>lib.get(ref)??null;
  const m=instances(doc).find(r=>nameOf(r)==='M1')!;
  const before=connect(doc,resolve),after=connect(move(doc,[m.id],{x:50,y:0},lib),resolve);
  for(const net of before.nets) for(const pin of net.pins)
    expect(after.netOfPin(pin.instanceId,pin.pin)).toBe(net.name);
});

it('copies an embedded bus device and its wires without changing its bus or aliasing an occupied bit',()=>{
  const source=parseSch('C {array.sym} 0 0 0 0 {name=X1[3:0]}\n[\nK {type=subcircuit}\nB 5 -1 -1 1 1 {name=A}\n]\nN -10 0 0 0 {lab=in}\nC {array.sym} 100 0 0 0 {name=x2[0]}\n');
  const selected=source.records.filter(r=>r.kind==='wire'||r.kind==='instance'&&nameOf(r)==='X1[3:0]');
  const moved=paste(source,copyRecords(source,selected.map(r=>r.id)),20,20).doc;
  const saved=parseSch(writeSch(moved));
  expect(instances(saved).map(nameOf)).toEqual(['X1[3:0]','x2[0]','X3[3:0]']);
  const pasted=saved.records.slice(-3);
  expect(pasted.map(r=>r.kind)).toEqual(['instance','embedded','wire']);
  expect(pasted[2]).toMatchObject({x1:10,y1:20,x2:20,y2:20,props:'lab=in'});
});

it('keeps a selected device attached to its selected wires through either group transform',()=>{
  const source=parseSch('C {devices/res.sym} 80 100 1 1 {name=R1}\nN 110 100 130 100 {lab=positive}\nN 50 100 30 100 {lab=negative}\n');
  const selected=source.records.map(r=>r.id);
  const device=instances(source)[0]!, before=connect(source,resolve);
  for(const action of ['Rotate','Flip'] as const){
    const result=connect(parseSch(writeSch(transformSelection(source,selected,action))),resolve);
    for(const pin of resolve(device.symbol)!.pins)
      expect(result.netOfPin(device.id,pin.name)).toBe(before.netOfPin(device.id,pin.name));
  }
});
