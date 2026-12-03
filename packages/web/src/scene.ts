import type { SchDocument, SchRecord, SymbolDef } from './coreAdapter';
import { attrs, substitute } from './attrs';
import { bounds, orient, distance, overlaps, type Bounds, type Point } from './geometry';
import { definition,type Library } from './model';
type Item={record:SchRecord; box:Bounds};
export const union=(a:Bounds|null,b:Bounds):Bounds=>a?{left:Math.min(a.left,b.left),right:Math.max(a.right,b.right),top:Math.min(a.top,b.top),bottom:Math.max(a.bottom,b.bottom)}:b;
const symBounds=new WeakMap<SymbolDef,Bounds>();
function recordBounds(r:SchRecord,lib:Library):Bounds|null {
  if('x1' in r) return bounds({x:r.x1,y:r.y1},{x:r.x2,y:r.y2});
  if(r.kind==='arc')return {left:r.x-r.r,right:r.x+r.r,top:r.y-r.r,bottom:r.y+r.r};
  if(r.kind==='poly')return r.points.reduce<Bounds|null>((b,[x,y])=>union(b,bounds({x,y},{x,y})),null);
  if(r.kind==='text'||r.kind==='instance') {
    let box:Bounds={left:-12,top:-12,right:12,bottom:12};
    if(r.kind==='instance'){
      const sym=definition(r,lib);
      if(sym) {
        let cached=symBounds.get(sym);
        if(!cached) {
          cached=buildScene({records:sym.doc.records.filter(x=>x.kind!=='instance'),trailing:''},lib).box??box;
          symBounds.set(sym,cached);
        }
        box=cached;
        const fields=sym.doc.records.filter(t=>t.kind==='text'&&t.text.includes('@'));
        if(fields.length){
          const props={...sym.template,...attrs(r.props)};
          for(const t of fields)if(t.kind==='text'){
            const actual=recordBounds({...t,text:substitute(t.text,props)},lib);
            if(actual)box=union(box,actual);
          }
        }
      }
    } else {
      const lines=r.text.split('\n'),size=Math.max(3,40*r.hsize);
      box={left:0,top:-size*.25,right:Math.max(...lines.map(l=>l.length),1)*size*.65,bottom:size*1.2*lines.length};
    }
    const a=orient({x:box.left,y:box.top},r.rot,r.flip),b=orient({x:box.right,y:box.bottom},r.rot,r.flip);
    return bounds({x:r.x+a.x,y:r.y+a.y},{x:r.x+b.x,y:r.y+b.y});
  }
  return null;
}
export function buildScene(doc:SchDocument,lib:Library) {
  const items:Item[]=[];
  let box:Bounds|null=null;
  for(const record of doc.records){ const b=recordBounds(record,lib); if(b){items.push({record,box:b});box=union(box,b);} }
  return {items,box};
}
export function hitTest(items:Item[],p:Point,tolerance:number) {
  const box={left:p.x-tolerance,right:p.x+tolerance,top:p.y-tolerance,bottom:p.y+tolerance};
  for(let i=items.length-1;i>=0;i--){
    const it=items[i]!,r=it.record;
    if(!overlaps(box,it.box))continue;
    if((r.kind==='wire'||r.kind==='line')&&distance(p,{x:r.x1,y:r.y1},{x:r.x2,y:r.y2})>tolerance)continue;
    return r;
  }
}
type Ink={ink:string;wire:string;text:string;mark:string};
type Ctx=CanvasRenderingContext2D;
const compiled=new WeakMap<SymbolDef,{drawing:Path2D;pins:Path2D;texts:Extract<SchRecord,{kind:'text'}>[] }>();
function primitive(p:Path2D|Ctx,r:SchRecord) {
  if(r.kind==='line'||r.kind==='wire'){p.moveTo(r.x1,r.y1);p.lineTo(r.x2,r.y2);}
  if(r.kind==='box')p.rect(r.x1,r.y1,r.x2-r.x1,r.y2-r.y1);
  if(r.kind==='arc'){const a=-r.start*Math.PI/180;p.moveTo(r.x+r.r*Math.cos(a),r.y+r.r*Math.sin(a));p.arc(r.x,r.y,Math.abs(r.r),a,a-r.sweep*Math.PI/180,r.sweep>0);}
  if(r.kind==='poly')r.points.forEach(([x,y],i)=>i?p.lineTo(x,y):p.moveTo(x,y));
}
function label(ctx:Ctx,r:Extract<SchRecord,{kind:'text'}>,props:Record<string,string>,color:string) {
  ctx.save();ctx.translate(r.x,r.y);ctx.rotate(r.rot*Math.PI/2);ctx.scale(r.flip?-1:1,1);
  const size=Math.max(3,40*r.vsize);
  ctx.font=size+'px monospace';ctx.fillStyle=color;ctx.textBaseline='top';
  const text=substitute(r.text,props);
  text.split('\n').forEach((l,i)=>ctx.fillText(l,0,i*size*1.2));ctx.restore();
}
const propCache=new WeakMap<object,Record<string,string>>();
export function drawRecord(ctx:Ctx,r:SchRecord,lib:Library,ink:Ink,scale:number) {
  ctx.lineWidth=1.35/scale;ctx.strokeStyle=r.kind==='wire'?ink.wire:ink.ink;
  if(r.kind==='instance'){
    ctx.save();ctx.translate(r.x,r.y);ctx.rotate(r.rot*Math.PI/2);ctx.scale(r.flip?-1:1,1);
    const sym=definition(r,lib);
    if(sym) {
      let c=compiled.get(sym);
      if(!c){c={drawing:new Path2D(),pins:new Path2D(),texts:[]};for(const sub of sym.doc.records){
        if(sub.kind==='text')c.texts.push(sub);
        else primitive(sub.kind==='box'&&sub.layer===5?c.pins:c.drawing,sub);
      }compiled.set(sym,c);}
      ctx.stroke(c.drawing);ctx.strokeStyle=ink.mark;ctx.stroke(c.pins);
      let props=propCache.get(r);
      if(!props){props={...sym.template,...attrs(r.props),symname:r.symbol.split('/').pop()!.replace(/\.sym$/,'')};propCache.set(r,props);}
      if(scale>.16) for(const t of c.texts) label(ctx,t,props,ink.text);
    } else {
      ctx.setLineDash([3,2]);ctx.strokeRect(-12,-12,24,24);ctx.fillStyle=ink.text;ctx.font='10px monospace';ctx.fillText(r.symbol,16,4);
    }
    ctx.restore();
  }else if(r.kind==='text')label(ctx,r,{},ink.text);
  else {ctx.beginPath();primitive(ctx,r);ctx.stroke();}
}
