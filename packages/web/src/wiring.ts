import type { SchDocument, SchRecord, WireRecord } from './coreAdapter';
import { route, snap, type Point } from './geometry';
import { instances, pins, shift, transformSelection, uid, type Library } from './model';
import type { Mode } from './tools';

export const ends=(w:WireRecord):[Point,Point]=>[{x:w.x1,y:w.y1},{x:w.x2,y:w.y2}];
export const equal=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y;
export const wires=(doc:SchDocument)=>doc.records.filter((r):r is WireRecord=>r.kind==='wire');
export function onWire(p:Point,w:WireRecord) {
  return (p.x-w.x1)*(w.y2-w.y1)===(p.y-w.y1)*(w.x2-w.x1)
    && (p.x-w.x1)*(p.x-w.x2)+(p.y-w.y1)*(p.y-w.y2)<=0;
}
const horizontal=(w:WireRecord)=>w.y1===w.y2;
const vertical=(w:WireRecord)=>w.x1===w.x2;
const segment=(a:Point,b:Point,props:string):WireRecord=>({kind:'wire',id:uid(),x1:a.x,y1:a.y,x2:b.x,y2:b.y,props,dirty:true});

export function addPath(doc:SchDocument,points:Point[],wide=false) {
  return addSegments(doc,points.slice(1).flatMap((p,i)=>equal(points[i]!,p)?[]:[segment(points[i]!,p,wide?'bus=true':'')]));
}
function addSegments(doc:SchDocument,added:WireRecord[]) {
  if(!added.length)return doc;
  const original=wires(doc),result=[...doc.records],all=[...original,...added];
  for(let candidate of added){
    // Keep an endpoint if removing it would turn an existing junction into a crossing.
    const mergedIds=new Set<string>();
    for(let i=0;i<result.length;){
      const w=result[i]!;
      if(w.kind!=='wire'){i++;continue;}
      const plain=/^\s*$/;
      const labelOnly=/^\s*lab\s*=\s*(?:"[^"]*"|[^\s]+)\s*$/;
      const props=w.props===candidate.props?w.props:
        plain.test(w.props)&&labelOnly.test(candidate.props)?candidate.props:
          plain.test(candidate.props)&&labelOnly.test(w.props)?w.props:undefined;
      if(props===undefined){i++;continue;}
      const along=horizontal(w)&&horizontal(candidate)&&w.y1===candidate.y1?'x':vertical(w)&&vertical(candidate)&&w.x1===candidate.x1?'y':undefined;
      if(!along){i++;continue;}
      const [a,b]=ends(w).sort((p,q)=>p[along]-q[along]),[c,d]=ends(candidate).sort((p,q)=>p[along]-q[along]);
      if(b![along]<c![along]||d![along]<a![along]){i++;continue;}
      const first=a![along]<c![along]?a!:c!,last=b![along]>d![along]?b!:d!;
      const protectedPoint=[a!,b!,c!,d!].some(p=>!equal(p,first)&&!equal(p,last)&&all.some(other=>
        other.id!==w.id&&other.id!==candidate.id&&onWire(p,other)&&!ends(other).some(q=>equal(p,q))
        && (along==='x'?other.y1!==other.y2:other.x1!==other.x2)));
      if(protectedPoint){i++;continue;}
      if(equal(first,a!)&&equal(last,b!)&&props===w.props&&!mergedIds.size){candidate=w;mergedIds.add(w.id);break;}
      const id=mergedIds.size?candidate.id:w.id;
      candidate={...w,id,props,x1:first.x,y1:first.y,x2:last.x,y2:last.y,dirty:true};
      mergedIds.add(w.id);result.splice(i,1);i=0;
    }
    const index=doc.records.findIndex(r=>r.id===candidate.id);
    if(!result.includes(candidate)){
      const next=index<0?-1:result.findIndex(r=>doc.records.indexOf(r)>index);
      result.splice(next<0?result.length:next,0,candidate);
    }
  }
  return result.length===doc.records.length&&result.every((r,i)=>r===doc.records[i])?doc:{...doc,records:result};
}
function attachmentPoints(r:SchRecord,lib:Library):Point[] {
  return r.kind==='wire'?ends(r):r.kind==='instance'?pins(r,lib):[];
}
export function relocate(doc:SchDocument,ids:string[],mode:Mode,delta:Point,lib:Library,allocate:()=>string=uid) {
  if(!ids.length)return doc;
  const selected=new Set(ids),turn=mode==='rotate'||mode==='flip-x'||mode==='flip-y';
  if(!turn&&!delta.x&&!delta.y)return doc;
  const moved=turn?transformSelection(doc,ids,mode==='rotate'?'Rotate':mode==='flip-x'?'Flip':'FlipY'):
    {...doc,records:doc.records.map(r=>selected.has(r.id)?shift(r,delta.x,delta.y):r)};
  if(mode==='move')return moved;
  const fixed=doc.records.filter(r=>!selected.has(r.id)),fixedWires=fixed.filter((r):r is WireRecord=>r.kind==='wire');
  const fixedPins=instances({records:fixed,trailing:''}).flatMap(r=>pins(r,lib));
  const fixedPoints=[...fixedPins,...fixedWires.flatMap(ends)];
  const moving=doc.records.filter(r=>selected.has(r.id));
  const replacements=new Map(moved.records.filter(r=>selected.has(r.id)).map(r=>[r.id,r]));
  const key=(p:Point)=>p.x+','+p.y;
  const movements=new Map<string,Point[]>();
  for(const old of moving){
    const next=replacements.get(old.id)!;
    const after=attachmentPoints(next,lib);
    attachmentPoints(old,lib).forEach((pt,i)=>movements.set(key(pt),[...(movements.get(key(pt))??[]),after[i]!]));
  }
  const contacts=[...fixedPoints,...moving.flatMap(r=>attachmentPoints(r,lib))];
  const usedEnds=new Set<string>(),rewritten=new Map<string,WireRecord[]>();
  const legs=(points:Point[],props:string,id?:string):WireRecord[]=>points.slice(1).map((p,i)=>{
    const a=points[i]!;
    return {kind:'wire',id:i===0&&id?id:allocate(),x1:a.x,y1:a.y,x2:p.x,y2:p.y,props,dirty:true};
  });
  const freeEnd=(pt:Point)=>{
    const targets=movements.get(key(pt));
    if(!targets?.length||!targets.every(p=>equal(p,targets[0]!))||equal(pt,targets[0]!))return;
    if(fixedPins.some(p=>equal(p,pt))||fixedWires.filter(w=>onWire(pt,w)).length!==1)return;
    return targets[0];
  };
  for(const w of fixedWires){
    const [a,b]=ends(w),c=freeEnd(a),d=freeEnd(b);
    if(!c&&!d||equal(c??a,d??b))continue;
    // Leave tapped wires in place and extend the shared connection to its new terminal.
    if(contacts.some(p=>onWire(p,w)&&!equal(p,a)&&!equal(p,b)))continue;
    const points=c&&!d?route(b,c,horizontal(w)).reverse():route(c??a,d??b,horizontal(w));
    rewritten.set(w.id,legs(points,w.props,w.id));
    if(c)usedEnds.add(key(a));if(d)usedEnds.add(key(b));
  }
  const bridges:WireRecord[]=[];
  const bridge=(a:Point,b:Point,props:string,verticalFirst=false)=>bridges.push(...legs(route(a,b,verticalFirst),props));
  for(const old of moving){
    const next=replacements.get(old.id)!;
    const before=attachmentPoints(old,lib),after=attachmentPoints(next,lib);
    before.forEach((pt,i)=>{
      if(usedEnds.has(key(pt)))return;
      const attached=fixedWires.find(w=>onWire(pt,w));
      if(attached||fixedPoints.some(p=>equal(p,pt)))bridge(pt,after[i]!,attached?.props??'',attached?horizontal(attached):false);
    });
    if(old.kind==='wire'&&next.kind==='wire'){
      const [a,b]=ends(old),[c,d]=ends(next);
      for(const contact of fixedPoints){
        if(equal(contact,a)||equal(contact,b)||!onWire(contact,old))continue;
        const t=Math.abs(b.x-a.x)>=Math.abs(b.y-a.y)?(contact.x-a.x)/(b.x-a.x):(contact.y-a.y)/(b.y-a.y);
        if(Number.isFinite(t))bridge(contact,{x:c.x+t*(d.x-c.x),y:c.y+t*(d.y-c.y)},old.props);
      }
    }
  }
  const base=rewritten.size?{...moved,records:moved.records.flatMap(r=>rewritten.get(r.id)??[r])}:moved;
  return addSegments(base,bridges);
}

export type SnapSite = Point & {kind:'pin'|'end';instance?:string;pin?:string;wire?:string;net?:string};
export function snapTarget(raw:Point,grid:number,gravity:number,sites:SnapSite[],segments:WireRecord[],onlyWire=false,offsets:Point[]=[]) {
  const gridPoint=snap(raw,grid),origin={x:0,y:0};
  const anchors=[origin,...offsets];
  let bestSite:{site:SnapSite;offset:Point;distance:number}|undefined;
  for(const offset of anchors){
    for(const site of sites){
      if(onlyWire&&site.kind==='pin')continue;
      const distance=Math.hypot(site.x-raw.x-offset.x,site.y-raw.y-offset.y);
      if(distance<=gravity&&(!bestSite||distance<bestSite.distance))bestSite={site,offset,distance};
    }
  }
  if(bestSite){
    const {site,offset}=bestSite;
    return {point:{x:site.x-offset.x,y:site.y-offset.y},kind:site.kind,site,wire:site.wire,contact:{x:site.x,y:site.y}};
  }
  let bestWire:{contact:Point;offset:Point;distance:number;wire:string}|undefined;
  for(const offset of anchors){
    const p={x:raw.x+offset.x,y:raw.y+offset.y};
    for(const w of segments){
      const [a,b]=ends(w),dx=b.x-a.x,dy=b.y-a.y;
      const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy||1)));
      if(t===0||t===1)continue;
      const projection={x:a.x+t*dx,y:a.y+t*dy};
      const distance=Math.hypot(p.x-projection.x,p.y-projection.y);
      if(distance>gravity||bestWire&&distance>=bestWire.distance)continue;
      const gridPoint=snap(p,grid);
      const contact=horizontal(w)?{x:Math.max(Math.min(a.x,b.x),Math.min(Math.max(a.x,b.x),gridPoint.x)),y:a.y}
        :vertical(w)?{x:a.x,y:Math.max(Math.min(a.y,b.y),Math.min(Math.max(a.y,b.y),gridPoint.y))}
        :projection;
      bestWire={contact,offset,distance,wire:w.id};
    }
  }
  if(!bestWire)return {point:gridPoint,kind:'grid' as const};
  const {contact,offset,wire}=bestWire;
  return {point:{x:contact.x-offset.x,y:contact.y-offset.y},kind:'wire' as const,wire,contact};
}

export function occupiedPins(doc:SchDocument,lib:Library) {
  return instances(doc).flatMap(r=>pins(r,lib).map(p=>({...p,id:r.id})));
}
