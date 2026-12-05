import type { InstanceRecord, SchDocument, SchRecord, SymbolDef, TextRecord } from './coreAdapter';
import { attrs, substitute } from './attrs';
import { bounds, orient, distance, overlaps, type Bounds, type Point } from './geometry';
import { definition,type Library } from './model';
type Item={record:SchRecord; box:Bounds};
export const union=(a:Bounds|null,b:Bounds):Bounds=>a?{left:Math.min(a.left,b.left),right:Math.max(a.right,b.right),top:Math.min(a.top,b.top),bottom:Math.max(a.bottom,b.bottom)}:b;
const symBounds=new WeakMap<SymbolDef,Bounds|null>();
const placeholder={left:-12,top:-12,right:12,bottom:12};
const textSize=(r:TextRecord)=>Math.max(3,40*r.vsize);
function transformBox(box:Bounds,r:TextRecord|InstanceRecord) {
  const a=orient({x:box.left,y:box.top},r.rot,r.flip),b=orient({x:box.right,y:box.bottom},r.rot,r.flip);
  return bounds({x:r.x+a.x,y:r.y+a.y},{x:r.x+b.x,y:r.y+b.y});
}
function recordBounds(r:SchRecord):Bounds|null {
  if('x1' in r) return bounds({x:r.x1,y:r.y1},{x:r.x2,y:r.y2});
  if(r.kind==='arc')return {left:r.x-r.r,right:r.x+r.r,top:r.y-r.r,bottom:r.y+r.r};
  if(r.kind==='poly')return r.points.reduce<Bounds|null>((b,[x,y])=>union(b,bounds({x,y},{x,y})),null);
  if(r.kind==='text'){
    const lines=r.text.split('\n'),size=textSize(r);
    return transformBox({left:0,top:-size*.25,right:Math.max(...lines.map(l=>l.length),1)*size*.65,bottom:size*1.2*lines.length},r);
  }
  return null;
}
const propCache=new WeakMap<InstanceRecord,{sym:SymbolDef;props:Record<string,string>}>();
function symbolProps(r:InstanceRecord,sym:SymbolDef) {
  const cached=propCache.get(r);
  if(cached?.sym===sym)return cached.props;
  const props={...sym.template,...attrs(r.props),symname:r.symbol.split('/').pop()!.replace(/\.sym$/,'')};
  propCache.set(r,{sym,props});
  return props;
}
function instanceBounds(r:InstanceRecord,lib:Library) {
  const sym=definition(r,lib);
  if(!sym){
    const box=transformBox({...placeholder,right:Math.max(12,16+r.symbol.length*6.5)},r);
    return {box,fitBox:box};
  }
  if(!symBounds.has(sym)){
    let geometry:Bounds|null=null;
    for(const part of sym.doc.records){
      if(part.kind==='text')continue;
      const b=recordBounds(part);
      if(b)geometry=union(geometry,b);
    }
    for(const pin of sym.pins)geometry=union(geometry,bounds(pin,pin));
    symBounds.set(sym,geometry);
  }
  let box=symBounds.get(sym)??null,fitBox=box;
  const props=symbolProps(r,sym);
  for(const part of sym.doc.records){
    if(part.kind!=='text')continue;
    const b=recordBounds({...part,text:substitute(part.text,props)})!;
    box=union(box,b);
    if(sym.type!=='netlist_commands'||!/@value\b/.test(part.text))fitBox=union(fitBox,b);
  }
  return {box:transformBox(box??placeholder,r),fitBox:transformBox(fitBox??placeholder,r)};
}
export function buildScene(doc:SchDocument,lib:Library) {
  const items:Item[]=[];
  let box:Bounds|null=null,fitBox:Bounds|null=null;
  for(const record of doc.records){
    const b=record.kind==='instance'?instanceBounds(record,lib):{box:recordBounds(record),fitBox:null};
    if(b.box){
      items.push({record,box:b.box});
      box=union(box,b.box);
      fitBox=union(fitBox,b.fitBox??b.box);
    }
  }
  return {items,box,fitBox};
}
export function hitRecords(items:Item[],p:Point,tolerance:number) {
  const box={left:p.x-tolerance,right:p.x+tolerance,top:p.y-tolerance,bottom:p.y+tolerance};
  return items.slice().reverse().filter(({record:r,box:b})=>overlaps(box,b)&&
    ((r.kind!=='wire'&&r.kind!=='line')||distance(p,{x:r.x1,y:r.y1},{x:r.x2,y:r.y2})<=tolerance)).map(it=>it.record);
}
export function hitTest(items:Item[],p:Point,tolerance:number) {return hitRecords(items,p,tolerance)[0];}
type Ink={ink:string;wire:string;text:string;mark:string;pin?:string;label?:string};
type Ctx=CanvasRenderingContext2D;
const compiled=new WeakMap<SymbolDef,{drawing:Path2D;pins:Path2D;texts:TextRecord[] }>();
function primitive(p:Path2D|Ctx,r:SchRecord) {
  if(r.kind==='line'||r.kind==='wire'){p.moveTo(r.x1,r.y1);p.lineTo(r.x2,r.y2);}
  if(r.kind==='box')p.rect(r.x1,r.y1,r.x2-r.x1,r.y2-r.y1);
  if(r.kind==='arc'){const a=-r.start*Math.PI/180;p.moveTo(r.x+r.r*Math.cos(a),r.y+r.r*Math.sin(a));p.arc(r.x,r.y,Math.abs(r.r),a,a-r.sweep*Math.PI/180,r.sweep>0);}
  if(r.kind==='poly')r.points.forEach(([x,y],i)=>i?p.lineTo(x,y):p.moveTo(x,y));
}
/** How to turn a text inside its own box so that it stays readable after rotation and mirroring. */
export function readable(r:{rot:number;flip:number},parent={rot:0,flip:0}) {
  const turn=(p:Point)=>orient(orient(p,r.rot,r.flip),parent.rot,parent.flip);
  const mirror=Boolean(r.flip)!==Boolean(parent.flip),along=turn({x:mirror?-1:1,y:0});
  return {mirror,upsideDown:along.x<0};
}
function label(ctx:Ctx,r:TextRecord,props:Record<string,string>,color:string,parent?:InstanceRecord) {
  ctx.save();ctx.translate(r.x,r.y);ctx.rotate(r.rot*Math.PI/2);ctx.scale(r.flip?-1:1,1);
  const size=textSize(r);
  ctx.font=size+'px '+canvasFont;ctx.fillStyle=color;ctx.textBaseline='top';
  const lines=substitute(r.text,props).split('\n'),{mirror,upsideDown}=readable(r,parent);
  const widths=mirror||upsideDown?lines.map(l=>ctx.measureText(l).width):[],width=Math.max(0,...widths);
  if(mirror){ctx.translate(width,0);ctx.scale(-1,1);}
  if(upsideDown){ctx.translate(width,size*1.2*lines.length);ctx.rotate(Math.PI);}
  // Lines stay aligned with the edge that touches the text's anchor.
  lines.forEach((l,i)=>ctx.fillText(l,mirror!==upsideDown?width-widths[i]!:0,i*size*1.2));ctx.restore();
}
/** Schematic lettering: a plain sans face, as drawing tools print it. */
export const canvasFont='"Helvetica Neue", Helvetica, Arial, "Liberation Sans", sans-serif';
/** Stroke width in screen pixels: grows as the drawing is enlarged. Devices are drawn heavier than wires. */
export const strokePixels=(scale:number)=>Math.min(2.8,Math.max(1.4,.8*scale+.6));
export const symbolPixels=(scale:number)=>Math.min(4,Math.max(2.2,1.2*scale+1));
export function drawRecord(ctx:Ctx,r:SchRecord,lib:Library,ink:Ink,scale:number) {
  ctx.lineWidth=(r.kind==='wire'?(attrs(r.props).bus==='true'?2.4:1)*strokePixels(scale):symbolPixels(scale))/scale;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle=r.kind==='wire'?ink.wire:ink.ink;
  if(r.kind==='instance'){
    ctx.save();ctx.translate(r.x,r.y);ctx.rotate(r.rot*Math.PI/2);ctx.scale(r.flip?-1:1,1);
    const sym=definition(r,lib);
    if(sym) {
      let c=compiled.get(sym);
      if(!c){c={drawing:new Path2D(),pins:new Path2D(),texts:[]};for(const sub of sym.doc.records){
        if(sub.kind==='text')c.texts.push(sub);
        else primitive(sub.kind==='box'&&sub.layer===5?c.pins:c.drawing,sub);
      }compiled.set(sym,c);}
      const isPin=['ipin','opin','iopin'].includes(sym.type),isLabel=['label','global'].includes(sym.type);
      if(isPin)ctx.strokeStyle=ink.pin??ink.mark;
      if(isLabel)ctx.strokeStyle=ink.label??ink.ink;
      ctx.stroke(c.drawing);
      // Pin squares belong to the symbol editor; on a placed device they are only clutter.
      if(isPin){ctx.strokeStyle=ink.pin??ink.mark;ctx.stroke(c.pins);}
      if(scale>.16&&c.texts.length){
        const props=symbolProps(r,sym);
        for(const t of c.texts)label(ctx,t,props,isPin?ink.pin??ink.text:isLabel?ink.label??ink.text:ink.text,r);
      }
    } else {
      ctx.setLineDash([3,2]);ctx.strokeRect(-12,-12,24,24);ctx.fillStyle=ink.text;ctx.font='10px '+canvasFont;ctx.fillText(r.symbol,16,4);
    }
    ctx.restore();
  }else if(r.kind==='text')label(ctx,r,{},ink.text);
  else {ctx.beginPath();primitive(ctx,r);ctx.stroke();}
}
