import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {connect,loadSymbol,parseSch,writeSch} from './coreAdapter';
import {stepHistory} from './files';
import {copyRecords,instances,paste} from './model';
import {addPath,onWire,relocate,snapTarget,wires} from './wiring';

const ref='devices/res.sym';
const def=loadSymbol(ref,ref,readFileSync('symbols/'+ref,'utf8'));
const lib=new Map([[ref,def]]);
const topology=(d:ReturnType<typeof parseSch>)=>connect(d,r=>lib.get(r)??null);
const point=(x:number,y:number)=>({x,y});

it('ignores zero-length legs and normalizes touched collinear overlaps',()=>{
  const doc=parseSch('N 40 0 0 0 {}\nN 60 0 80 0 {}\nN 0 70 70 70 {}\n');
  const next=addPath(doc,[point(20,0),point(20,0),point(70,0)]);
  expect(wires(next)).toHaveLength(2);
  expect(wires(next)[0]).toMatchObject({x1:0,x2:80});
  expect(next.records.at(-1)).toBe(doc.records.at(-1));
  expect(addPath(doc,[point(0,0),point(0,0)])).toBe(doc);
});

it('leaves interior crossings independent, and connects T endpoints',()=>{
  const source=parseSch('N 0 20 80 20 {}\n');
  const cross=addPath(source,[point(40,0),point(40,40)]);
  expect(topology(cross).nets).toHaveLength(2);expect(topology(cross).junctions).toEqual([]);
  const tee=addPath(source,[point(40,0),point(40,20)]);
  expect(topology(tee).nets).toHaveLength(1);expect(topology(tee).junctions).toEqual([[40,20]]);
  const extended=addPath(tee,[point(40,20),point(40,40)]);
  expect(topology(extended).nets).toHaveLength(1);expect(topology(extended).junctions).toEqual([[40,20]]);
});

it('projects on a wire at the nearest grid point and snaps offset device terminals',()=>{
  const wire=wires(parseSch('N 5 30 90 30 {}\n'))[0]!;
  expect(snapTarget(point(38,25),10,8,[],[wire])).toMatchObject({point:point(40,30),kind:'wire',wire:wire.id});
  expect(snapTarget(point(5,-4),10,8,[{...point(5,30),kind:'pin'}],[],false,[point(0,30)]))
    .toMatchObject({point:point(5,0),kind:'pin'});
  expect(snapTarget(point(35,30),10,1,[],[wire])).toMatchObject({point:point(40,30),kind:'wire'});
  expect(snapTarget(point(36,30),10,8,[{...point(33,30),kind:'pin'}],[wire])).toMatchObject({point:point(33,30),kind:'pin'});
  expect(onWire(point(60,30),wire)).toBe(true);
});

const source='C {devices/res.sym} 100 120 0 0 {name=R1}\nN 100 20 100 90 {lab=in}\nN 100 150 100 220 {lab=out}\n';
it.each(['stretch','rotate'] as const)('preserves the device pin nets through %s and undo',mode=>{
  const doc=parseSch(source),id=instances(doc)[0]!.id;
  const before=topology(doc),next=relocate(doc,[id],mode,point(70,20),lib);
  expect(wires(next).every(w=>w.x1===w.x2||w.y1===w.y2)).toBe(true);
  expect(wires(next).every(w=>w.x1!==w.x2||w.y1!==w.y2)).toBe(true);
  const after=topology(next);
  expect(after.diagnostics.filter(d=>d.severity==='error')).toEqual([]);
  for(const pin of def.pins)expect(after.netOfPin(id,pin.name)).toBe(before.netOfPin(id,pin.name));
  const undo=stepHistory({path:'cell.sch',doc:next,past:[doc],future:[],saved:doc,mtime:null},false).doc;
  expect(writeSch(undo)).toBe(source);
  for(const pin of def.pins)expect(topology(undo).netOfPin(id,pin.name)).toBe(before.netOfPin(id,pin.name));
});

it('detaches a plain move and copies a device with an internally connected group',()=>{
  const doc=parseSch(source),id=instances(doc)[0]!.id;
  expect(topology(relocate(doc,[id],'move',point(100,0),lib)).netOfPin(id,'P')).not.toBe('in');
  const {doc:copied}=paste(doc,copyRecords(doc,doc.records.map(r=>r.id)),150,0);
  const r2=instances(copied)[1]!;
  expect(topology(copied).netOfPin(r2.id,'P')).toBe('in');
  expect(topology(copied).netOfPin(r2.id,'M')).toBe('out');
  expect(topology(doc).nets.map(n=>n.pins.length)).toEqual([1,1]);
});

it('keeps a stationary pin-to-pin contact attached after stretch',()=>{
  const doc=parseSch('C {devices/res.sym} 0 0 0 0 {name=R1}\nC {devices/res.sym} 0 60 0 0 {name=R2}\n');
  const [a,b]=instances(doc);
  const after=topology(relocate(doc,[b!.id],'stretch',point(40,20),lib));
  expect(after.netOfPin(a!.id,'M')).toBe(after.netOfPin(b!.id,'P'));
});

it('shortens an unbranched wire when stretching a terminal back along its axis',()=>{
  const doc=parseSch(source),r=instances(doc)[0]!;
  const moved=relocate(doc,[r.id],'stretch',point(0,-20),lib);
  expect(wires(moved).find(w=>w.props==='lab=in')).toMatchObject({x1:100,y1:20,x2:100,y2:70});
  expect(topology(moved).netOfPin(r.id,'P')).toBe('in');
  expect(topology(moved).diagnostics.filter(d=>d.code==='dangling-wire')).toHaveLength(2);
});

it('does not pull a stationary tap away when stretching its device',()=>{
  const doc=parseSch('C {devices/res.sym} 100 120 0 0 {name=R1}\nN 100 20 100 90 {lab=in}\nN 100 60 140 60 {}\n');
  const r=instances(doc)[0]!,tap=wires(doc)[1]!;
  const moved=relocate(doc,[r.id],'stretch',point(40,0),lib);
  expect(topology(moved).netOfWire(tap.id)).toBe(topology(moved).netOfPin(r.id,'P'));
  expect(moved.records.find(r=>r.id===tap.id)).toBe(tap);
});

it('merges a plain extension of a named wire and preserves the net name',()=>{
  const doc=parseSch('N 0 0 40 0 {lab=out}\n');
  const extended=addPath(doc,[point(20,0),point(60,0)]);
  expect(wires(extended)).toHaveLength(1);
  expect(topology(extended).nets[0]?.name).toBe('out');
});
