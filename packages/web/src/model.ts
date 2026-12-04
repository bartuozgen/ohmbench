import { symbolReference, applyOps, expandBus, uniqueInstanceName, type SchDocument, type SchRecord, type InstanceRecord, type SymbolDef, type EditOp } from './coreAdapter';
import { attrs, property } from './attrs';
import { orient, type Point } from './geometry';
export type Library = ReadonlyMap<string,SymbolDef>;
export const instances=(doc:SchDocument)=>doc.records.filter((r):r is InstanceRecord=>r.kind==='instance');
const names=new WeakMap<InstanceRecord,string>();
export function nameOf(r:InstanceRecord){
  let name=names.get(r);
  if(!name){name=attrs(r.props).name||r.id;names.set(r,name);}
  return name;
}
export const definition=(r:InstanceRecord,lib:Library)=>lib.get('#embedded/'+r.id)??lib.get(symbolReference(r));
export const uid=()=>crypto.randomUUID();
export function pins(r:InstanceRecord,lib:Library) {
  return (definition(r,lib)?.pins||[]).map(pin=>{
    const p=orient(pin,r.rot,r.flip);
    return {x:p.x+r.x,y:p.y+r.y,name:pin.name};
  });
}
export function shift(r:SchRecord,dx:number,dy:number):SchRecord {
  if('x' in r) return {...r,x:r.x+dx,y:r.y+dy,dirty:true};
  if('x1' in r) return {...r,x1:r.x1+dx,y1:r.y1+dy,x2:r.x2+dx,y2:r.y2+dy,dirty:true};
  if(r.kind==='poly') return {...r,points:r.points.map(([x,y])=>[x+dx,y+dy]),dirty:true};
  return r;
}
type LocalEdit = {op:'replace_records'; replacements:Map<string,SchRecord>; additions?:SchRecord[]};
export function edit(doc:SchDocument,ops:(EditOp|LocalEdit)[],lib:Library,path:string):SchDocument {
  return ops.reduce((d,op)=>op.op==='replace_records' ? {...d,records:[...d.records.map(r=>op.replacements.get(r.id)??r),...(op.additions??[])]} : applyOps(d,[op],ref=>lib.get(ref)??null,path),doc);
}
export function move(doc:SchDocument,ids:string[],delta:Point,lib:Library):SchDocument {
  return applyOps(doc,[{op:'move',ids,dx:delta.x,dy:delta.y}],ref=>lib.get(ref)??null,'');
}
export function paste(doc:SchDocument,records:SchRecord[],dx=20,dy=20) {
  const names=new Set(instances(doc).flatMap(r=>expandBus(nameOf(r).toLowerCase())));
  const added=records.map(r=>{
    let next=shift({...r,id:uid()},dx,dy);
    if(r.kind==='instance'&&next.kind==='instance') {
      const name=uniqueInstanceName(nameOf(r),names,true);
      for(const bit of expandBus(name.toLowerCase())) names.add(bit);
      next={...next,props:property(next.props,'name',name)};
    }
    return next;
  });
  return {doc:{...doc,records:[...doc.records,...added]},ids:added.map(r=>r.id)};
}
export const blank = ():SchDocument=>({records:[{kind:'header',id:uid(),tag:'v',text:'xschem version=3.4.0 file_version=1.2',dirty:true},...(['G','K','V','S','E'] as const).map(tag=>({kind:'header' as const,tag,id:uid(),text:'',dirty:true}))],trailing:'\n'});
export function makeSymbol(doc:SchDocument,lib:Library) {
  const symbol=blank(), pins=instances(doc).filter(r=>/^(ipin|opin|iopin)$/.test(lib.get(r.symbol)?.type||r.symbol.split('/').pop()?.replace('.sym','')||''));
  const h=Math.max(40,20*(pins.length+1));
  const objects:SchRecord[]=[{kind:'box',id:uid(),dirty:true,layer:4,x1:-50,y1:0,x2:50,y2:h,props:''}];
  pins.forEach((r,i)=>{
    const type=lib.get(r.symbol)?.type||r.symbol.split('/').pop()?.replace('.sym','');
    const dir=type==='opin'?'out':type==='ipin'?'in':'inout', x=dir==='out'?50:-50,y=20*(i+1),name=attrs(r.props).lab||nameOf(r);
    objects.push({kind:'box',id:uid(),dirty:true,layer:5,x1:x-2.5,y1:y-2.5,x2:x+2.5,y2:y+2.5,props:property('dir='+dir,'name',name)},
      {kind:'text',id:uid(),dirty:true,text:name,x:x<0?x+6:0,y:y-4,rot:0,flip:0,hsize:.2,vsize:.2,props:''});
  });
  const k=symbol.records.find(r=>r.kind==='header'&&r.tag==='K');
  if(k?.kind==='header') k.text='type=subcircuit\nformat="@name @pinlist @symname"\ntemplate="name=x1"';
  return {...symbol,records:[...symbol.records,...objects]};
}

export function mapEditIds(ops:EditOp[],ids:ReadonlyMap<string,string>):EditOp[] {
  const local=(id:string)=>ids.get(id)??id;
  return ops.map(op=>{
    if(op.op==='delete'||op.op==='move')return {...op,ids:op.ids.map(local)};
    if(op.op==='set_prop')return {...op,instance:local(op.instance)};
    return op;
  });
}

export function transformSelection(doc:SchDocument,ids:string[],action:'Rotate'|'Flip'|'FlipY'):SchDocument {
  const selected=new Set(ids),records=doc.records.filter(r=>selected.has(r.id));
  const first=records[0];
  if(!first)return doc;
  const pivot='x' in first?{x:first.x,y:first.y}:'x1' in first?{x:first.x1,y:first.y1}:first.kind==='poly'&&first.points[0]?{x:first.points[0][0],y:first.points[0][1]}:{x:0,y:0};
  const turn=action==='Rotate';
  const transform=(x:number,y:number)=>{const p=orient({x:x-pivot.x,y:y-pivot.y},turn?1:0,turn?0:1);if(action==='FlipY'){p.x=-p.x;p.y=-p.y;}return {x:p.x+pivot.x,y:p.y+pivot.y};};
  return {...doc,records:doc.records.map((r):SchRecord=>{
    if(!selected.has(r.id))return r;
    if('rot' in r)return {...r,...transform(r.x,r.y),rot:(turn?(r.rot+1)%4:((action==='FlipY'?6:4)-r.rot)%4) as 0|1|2|3,flip:turn?r.flip:r.flip?0:1,dirty:true};
    if('x1' in r){const a=transform(r.x1,r.y1),b=transform(r.x2,r.y2);return {...r,x1:a.x,y1:a.y,x2:b.x,y2:b.y,dirty:true};}
    if(r.kind==='arc')return {...r,...transform(r.x,r.y),start:turn?r.start-90:(action==='FlipY'?360:180)-r.start,sweep:turn?r.sweep:-r.sweep,dirty:true};
    if(r.kind==='poly')return {...r,points:r.points.map(([x,y])=>{const p=transform(x,y);return [p.x,p.y];}),dirty:true};
    return r;
  })};
}
export function copyRecords(doc:SchDocument,ids:string[]){
  const selected=new Set(ids);
  return doc.records.filter((r,i)=>selected.has(r.id)||(r.kind==='embedded'&&selected.has(doc.records[i-1]?.id??'')));
}
