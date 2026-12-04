import { connect, type SchDocument, type SchRecord, type WireRecord } from './coreAdapter';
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
  const nets=connect(doc,r=>lib.get(r)??null);
  const links:Link[]=[];
  const freeEnd=(pt:Point)=>{
    const targets=movements.get(key(pt));
    if(!targets?.length||!targets.every(p=>equal(p,targets[0]!))||equal(pt,targets[0]!))return;
    if(fixedPins.some(p=>equal(p,pt))||fixedWires.filter(w=>onWire(pt,w)).length!==1)return;
    return targets[0];
  };
  for(const w of fixedWires){
    const [a,b]=ends(w),c=freeEnd(a),d=freeEnd(b);
    if(!c&&!d||equal(c??a,d??b))continue;
    const net=nets.netOfWire(w.id),link=(from:Point,to:Point)=>links.push({a:from,b:to,props:w.props,verticalFirst:horizontal(w),net});
    // A tapped wire keeps the part between its taps and only the loose ends follow.
    const taps=contacts.filter(p=>onWire(p,w)&&!equal(p,a)&&!equal(p,b)).sort((p,q)=>Math.hypot(p.x-a.x,p.y-a.y)-Math.hypot(q.x-a.x,q.y-a.y));
    const first=c?taps[0]:a,last=d?taps.at(-1):b;
    if(!first||!last){link(c??a,d??b);rewritten.set(w.id,[]);}
    else{
      rewritten.set(w.id,equal(first,last)?[]:[{...w,x1:first.x,y1:first.y,x2:last.x,y2:last.y,dirty:true}]);
      if(c)link(first,c);
      if(d)link(last,d);
    }
    if(c)usedEnds.add(key(a));if(d)usedEnds.add(key(b));
  }
  for(const old of moving){
    const next=replacements.get(old.id)!;
    const before=attachmentPoints(old,lib),after=attachmentPoints(next,lib);
    const net=(i:number)=>old.kind==='wire'?nets.netOfWire(old.id):old.kind==='instance'?nets.netOfPin(old.id,pins(old,lib)[i]!.name):undefined;
    before.forEach((pt,i)=>{
      if(usedEnds.has(key(pt)))return;
      const attached=fixedWires.find(w=>onWire(pt,w));
      if(attached||fixedPoints.some(p=>equal(p,pt)))links.push({a:pt,b:after[i]!,props:attached?.props??'',verticalFirst:attached?horizontal(attached):false,net:net(i)});
    });
    if(old.kind==='wire'&&next.kind==='wire'){
      const [a,b]=ends(old),[c,d]=ends(next);
      for(const contact of fixedPoints){
        if(equal(contact,a)||equal(contact,b)||!onWire(contact,old))continue;
        const t=Math.abs(b.x-a.x)>=Math.abs(b.y-a.y)?(contact.x-a.x)/(b.x-a.x):(contact.y-a.y)/(b.y-a.y);
        if(Number.isFinite(t))links.push({a:contact,b:{x:c.x+t*(d.x-c.x),y:c.y+t*(d.y-c.y)},props:old.props,verticalFirst:false,net:nets.netOfWire(old.id)});
      }
    }
  }
  const base=rewritten.size?{...moved,records:moved.records.flatMap(r=>rewritten.get(r.id)??[r])}:moved;
  const points:Tagged[]=[],segments:{w:WireRecord;net?:string}[]=[];
  for(const r of base.records){
    if(r.kind==='wire'){const net=nets.netOfWire(r.id);segments.push({w:r,net});points.push(...ends(r).map(p=>({...p,net})));}
    if(r.kind==='instance')points.push(...pins(r,lib).map(p=>({x:p.x,y:p.y,net:nets.netOfPin(r.id,p.name)})));
  }
  const added:WireRecord[]=[],routed=new Set<string>();
  // Straight links have no alternative, so the others make room for them.
  for(const link of links.filter(l=>!equal(l.a,l.b)).sort((p,q)=>Number(p.a.x!==p.b.x&&p.a.y!==p.b.y)-Number(q.a.x!==q.b.x&&q.a.y!==q.b.y))){
    const id=key(link.a)+' '+key(link.b);
    if(routed.has(id))continue;
    routed.add(id);
    const path=clearRoute(link,points,segments),legs=path.slice(1).map((p,i):WireRecord=>({kind:'wire',id:allocate(),x1:path[i]!.x,y1:path[i]!.y,x2:p.x,y2:p.y,props:link.props,dirty:true}));
    added.push(...legs);
    for(const w of legs){segments.push({w,net:link.net});points.push(...ends(w).map(p=>({...p,net:link.net})));}
  }
  return addSegments(base,added);
}
interface Link {a:Point;b:Point;props:string;verticalFirst:boolean;net?:string}
type Tagged=Point&{net?:string};

/** The shortest simple path that touches no other net. Crossing another wire is fine; ending, turning or running along it is not. */
function clearRoute({a,b,net,verticalFirst}:Link,points:Tagged[],segments:{w:WireRecord;net?:string}[]):Point[] {
  const foreignPoints=points.filter(p=>p.net!==net),foreignWires=segments.filter(s=>s.net!==net).map(s=>s.w);
  const clean=(path:Point[])=>path.filter((p,i)=>!i||!equal(p,path[i-1]!)).filter((p,i,all)=>{
    const q=all[i-1],r=all[i+1];
    return !q||!r||!(q.x===p.x&&p.x===r.x&&(p.y-q.y)*(r.y-p.y)>0||q.y===p.y&&p.y===r.y&&(p.x-q.x)*(r.x-p.x)>0);
  });
  const clear=(path:Point[])=>path.every((p,i)=>{
    if(foreignWires.some(w=>onWire(p,w)))return false;
    if(!i)return true;
    const q=path[i-1]!,leg={x1:q.x,y1:q.y,x2:p.x,y2:p.y} as WireRecord;
    return !foreignPoints.some(f=>onWire(f,leg));
  });
  const preferred=route(a,b,verticalFirst);
  if(clear(preferred))return preferred;
  const other=route(a,b,!verticalFirst);
  if(clear(other))return other;
  const offsets=(p:number,q:number)=>{
    const low=Math.floor((Math.min(p,q)-80)/10)*10,high=Math.max(p,q)+80,list:number[]=[];
    for(let v=low;v<=high;v+=10)list.push(v);
    return list.sort((u,v)=>Math.abs(u-p)+Math.abs(u-q)-Math.abs(v-p)-Math.abs(v-q));
  };
  const xs=offsets(a.x,b.x),ys=offsets(a.y,b.y);
  const length=(path:Point[])=>path.slice(1).reduce((n,p,i)=>n+Math.abs(p.x-path[i]!.x)+Math.abs(p.y-path[i]!.y),0);
  const bent=[...xs.map(x=>[a,{x,y:a.y},{x,y:b.y},b]),...ys.map(y=>[a,{x:a.x,y},{x:b.x,y},b])].map(clean).sort((p,q)=>length(p)-length(q)).find(clear);
  if(bent)return bent;
  return xs.flatMap(x=>ys.flatMap(y=>[[a,{x,y:a.y},{x,y},{x:b.x,y},b],[a,{x:a.x,y},{x,y},{x,y:b.y},b]])).map(clean).sort((p,q)=>length(p)-length(q)).find(clear)??preferred;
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
