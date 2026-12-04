import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useImperativeHandle, type Ref, type PointerEvent as ReactPointer } from 'react';
import type { Connectivity, EditOp, InstanceRecord, SchDocument, SchRecord } from './coreAdapter';
import { engineering } from './waves';
import { attrs, property } from './attrs';
import { annotationFont, bounds, fit, overlaps, placeLabel, route, screen, snap, world, zoom, type Bounds, type Point, type View } from './geometry';
import { RenderCache } from './renderCache';
import { buildScene, drawRecord, hitTest } from './scene';
import { edit, instances, move, nameOf, pins, uid, type Library } from './model';
import { toolReducer, type Mode } from './tools';
export interface CanvasHandle { choose(m:Mode):void; fit():void; worldToScreen(p:Point):Point }
interface Props {
  ref?:Ref<CanvasHandle>; doc:SchDocument; lib:Library; path:string; skin:string; selection:string[]; select(ids:string[]):void;
  commit(d:SchDocument):void; error(msg:string):void; insert():void; symbol:string; connectivity?:Connectivity;
  net:string; pickNet(net:string):void; changes:EditOp[]; proposed:boolean; before?:SchDocument;
  op:Record<string,Record<string,number>>; nodes?:Record<string,number>; marks:Point[][]; mark(p:Point[]):void; properties():void;
}
type Gesture={type:'box'|'pan'|'move'|'pen';start:Point;screen:Point;last:Point;view:View;points:Point[];add:boolean};
export function Schematic(p:Props) {
  const canvas=useRef<HTMLCanvasElement>(null),holder=useRef<HTMLDivElement>(null),palette=useRef<HTMLDivElement>(null);
  const [size,setSize]=useState({w:500,h:400}),[view,setView]=useState({x:250,y:200,scale:1});
  const [tool,dispatch]=useReducer(toolReducer,{mode:'select'}),[gesture,setGesture]=useState<Gesture|null>(null);
  const [entry,setEntry]=useState<{value:string;at:Point;key:string;r?:InstanceRecord;pin?:boolean}|null>(null);
  const paintCache=useRef<RenderCache|null>(null);
  const [keyboardPoint,setKeyboardPoint]=useState<Point|null>(null);
  const space=useRef(false),initial=useRef(''),autoFit=useRef(true),[vertical,setVertical]=useState(false);
  const scene=useMemo(()=>buildScene(p.doc,p.lib),[p.doc,p.lib]);
  const allPins=useMemo(()=>instances(p.doc).flatMap(r=>pins(r,p.lib)),[p.doc,p.lib]);
  const previousScene=useMemo(()=>p.before?buildScene(p.before,p.lib):undefined,[p.before,p.lib]);
  const before=useMemo(()=>p.before?new Map(instances(p.before).map(r=>[nameOf(r),attrs(r.props)])):new Map(),[p.before]);
  const frame=()=>{
    const el=holder.current,tools=palette.current;
    if(el)setView(fit(scene.fitBox,el.clientWidth,el.clientHeight,tools?tools.offsetLeft+tools.offsetWidth:0));
  };
  const fitPage=()=>{autoFit.current=true;frame();};
  const choose=(mode:Mode)=>{setEntry(null);setKeyboardPoint(null);setGesture(null);dispatch({type:'choose',mode});};
  useImperativeHandle(p.ref,()=>({choose,fit:fitPage,worldToScreen(pt){const q=screen(view,pt),rect=canvas.current!.getBoundingClientRect();return {x:q.x+rect.left,y:q.y+rect.top};}}));
  useLayoutEffect(()=>{const el=holder.current!;const ob=new ResizeObserver(()=>setSize({w:el.clientWidth,h:el.clientHeight}));ob.observe(el);return ()=>ob.disconnect();},[]);
  useEffect(()=>{if(initial.current!==p.path && holder.current?.clientWidth){initial.current=p.path;fitPage();choose('select');}},[p.path,scene]);
  useLayoutEffect(()=>{if(autoFit.current)frame();},[p.lib,p.path,size.w,size.h]);
  useEffect(()=>{const down=(e:KeyboardEvent)=>{if((e.target as HTMLElement).closest('input,textarea,select,dialog,[contenteditable=true]'))return;
    if(e.code==='Space'&&e.target===canvas.current){space.current=true;e.preventDefault();}if(e.key==='Escape')choose('select');if(e.key==='Tab'&&tool.mode==='wire'&&tool.anchor){e.preventDefault();setVertical(v=>!v);}
  };const up=()=>{space.current=false;};window.addEventListener('keydown',down);window.addEventListener('keyup',up);window.addEventListener('blur',up);return()=>{window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);window.removeEventListener('blur',up);};},[tool.mode,tool.anchor]);
  useEffect(()=>{const el=canvas.current!;
    const wheel=(e:WheelEvent)=>{autoFit.current=false;e.preventDefault();const r=el.getBoundingClientRect(),q={x:e.clientX-r.x,y:e.clientY-r.y},unit=e.deltaMode===1?16:1;
      setView(v=>e.ctrlKey||e.metaKey?zoom(v,q,Math.exp(-e.deltaY*.012*unit)):{...v,x:v.x-(e.shiftKey?e.deltaY:e.deltaX)*unit,y:v.y-(e.shiftKey?0:e.deltaY)*unit});};
    el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[]);
  const dragDelta=gesture?snap({x:gesture.last.x-gesture.start.x,y:gesture.last.y-gesture.start.y}):{x:0,y:0};
  const drawn=useMemo(()=>gesture?.type==='move'?buildScene(move(p.doc,p.selection,dragDelta,p.lib),p.lib):scene,[scene,gesture?.type,dragDelta.x,dragDelta.y,p.selection]);
  useLayoutEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d');if(!ctx)return;
    const pixel=window.devicePixelRatio||1;
    const w=size.w,h=size.h;
    if(el.width!==Math.round(w*pixel)||el.height!==Math.round(h*pixel)){el.width=Math.round(w*pixel);el.height=Math.round(h*pixel);}
    ctx.setTransform(pixel,0,0,pixel,0,0);ctx.clearRect(0,0,w,h);
    const css=getComputedStyle(el),color=(v:string)=>css.getPropertyValue('--s-'+v).trim();
    const ink={ink:color('ink'),wire:p.skin==='b'?color('t2'):color('ink'),text:color('t2'),mark:color('mark')};
    const extent=bounds(world(view,{x:0,y:0}),world(view,{x:w,y:h})),sel=new Set(p.selection);
    paintCache.current??=new RenderCache();
    paintCache.current.paint(ctx,drawn,p.lib,ink,p.skin,view,w,h,pixel);
    ctx.translate(view.x,view.y);ctx.scale(view.scale,view.scale);
    const occupied=drawn.items.filter(it=>overlaps(extent,it.box)).map(it=>it.box);
    const tools=palette.current;
    if(tools)occupied.push(bounds(world(view,{x:tools.offsetLeft,y:tools.offsetTop}),world(view,{x:tools.offsetLeft+tools.offsetWidth,y:tools.offsetTop+tools.offsetHeight})));
    const proposals:{anchor:Bounds;old:string;value?:string}[]=[],annotations:{anchor:Bounds;text:string}[]=[];
    if(p.proposed&&previousScene&&p.changes.length){
      const removed=new Set(p.changes.flatMap(op=>op.op==='delete'||op.op==='move'?op.ids:[]));
      for(const it of previousScene.items)if(removed.has(it.record.id)&&overlaps(extent,it.box)){
        occupied.push(it.box);
        ctx.save();ctx.globalAlpha=.55;ctx.setLineDash([4/view.scale,3/view.scale]);
        drawRecord(ctx,it.record,p.lib,{ink:color('ref'),wire:color('ref'),text:color('ref'),mark:color('ref')},view.scale);ctx.restore();
      }
    }
    const highlighted=p.connectivity?.nets.find(n=>n.name===p.net),netIds=new Set(highlighted?.wireIds);
    for(const {record:r,box:b} of drawn.items){
      if(!overlaps(extent,b))continue;
      if(!sel.has(r.id)&&!p.changes.length&&!netIds.has(r.id)&&!(r.kind==='instance'&&(p.op[nameOf(r)]||p.op[nameOf(r).toLowerCase()])))continue;
      const changes=p.changes.filter(op=>op.op==='set_prop'&&r.kind==='instance'&&(op.instance===r.id||op.instance===nameOf(r)));
      const changed=changes.length||p.changes.some(op=>('ids' in op&&op.ids.includes(r.id))||(op.op==='add_instance'&&r.kind==='instance'&&r.x===op.x&&r.y===op.y)||(op.op==='add_wire'&&r.kind==='wire'&&r.x1===op.x1&&r.y1===op.y1&&r.x2===op.x2&&r.y2===op.y2));
      if(sel.has(r.id)||changed){occupied.push({left:b.left-4,top:b.top-4,right:b.right+4,bottom:b.bottom+4});ctx.save();ctx.strokeStyle=changed?color('mark'):color('new');ctx.lineWidth=1.5/view.scale;ctx.setLineDash([5/view.scale,3/view.scale]);ctx.strokeRect(b.left-4,b.top-4,b.right-b.left+8,b.bottom-b.top+8);ctx.restore();}
      if(netIds.has(r.id))drawRecord(ctx,r,p.lib,{...ink,wire:color('new')},view.scale);
      if(r.kind==='instance'){
        const op=p.op[nameOf(r).toLowerCase()]??p.op[nameOf(r)];
        if(op?.id!=null)annotations.push({anchor:b,text:'Id '+engineering(op.id,'A')});
        for(const change of changes){
          if(change.op!=='set_prop')continue;
          const old=before.get(nameOf(r))?.[change.key]??'∅';
          proposals.push({anchor:b,old:change.key+' '+old,value:p.proposed?(change.value??'∅'):undefined});
        }
      }
    }
    ctx.fillStyle=ink.wire;
    for(const [x,y] of p.connectivity?.junctions??[]){ctx.beginPath();ctx.arc(x,y,2.5,0,Math.PI*2);ctx.fill();}
    if(p.nodes&&p.connectivity){
      const wires=new Map(p.doc.records.filter(r=>r.kind==='wire').map(r=>[r.id,r]));
      for(const n of p.connectivity.nets){
        const voltage=p.nodes[n.name]??p.nodes[n.name.toLowerCase()];
        const wire=wires.get(n.wireIds[0]??'');
        if(voltage!=null&&wire){
          const midpoint={x:(wire.x1+wire.x2)/2,y:(wire.y1+wire.y2)/2};
          annotations.push({anchor:bounds(midpoint,midpoint),text:engineering(voltage,'V')});
        }
      }
    }
    const font=annotationFont(view.scale),gap=Math.max(6/view.scale,6);
    const overlay=(anchor:Bounds,text:string,fontSize:number,inkColor:string,value?:string)=>{
      ctx.font=fontSize+'px monospace';ctx.textAlign='left';ctx.textBaseline='middle';
      const oldWidth=ctx.measureText(text).width,space=fontSize*.6,pad=fontSize*.24;
      const width=oldWidth+(value===undefined?0:space+ctx.measureText(value).width);
      const box=placeLabel(anchor,width+pad*2,fontSize*1.4,extent,occupied,gap);
      if(!box)return;
      occupied.push(box);
      const x=box.left+pad,y=(box.top+box.bottom)/2;
      if(value!==undefined||inkColor==='ref'){
        ctx.fillStyle=color('canvas');ctx.fillRect(box.left,box.top,box.right-box.left,box.bottom-box.top);
      }
      ctx.fillStyle=color(inkColor);ctx.fillText(text,x,y);
      if(value!==undefined){
        ctx.strokeStyle=color('ref');ctx.lineWidth=1/view.scale;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(x+oldWidth,y);ctx.stroke();
        ctx.fillStyle=color('new');ctx.fillText(value,x+oldWidth+space,y);
      }
    };
    ctx.save();
    for(const {anchor,old,value} of proposals)overlay(anchor,old,Math.max(11,12/view.scale),'ref',value);
    if(font!==null)for(const {anchor,text} of annotations)overlay(anchor,text,font/view.scale,'op');
    ctx.restore();
    const stroke=(pts:Point[],color:string)=>{ctx.strokeStyle=color;ctx.lineWidth=1.8/view.scale;ctx.beginPath();pts.forEach((q,i)=>i?ctx.lineTo(q.x,q.y):ctx.moveTo(q.x,q.y));ctx.stroke();};
    for(const strokePoints of p.marks)stroke(strokePoints,color('mark'));
    if(gesture?.type==='pen')stroke(gesture.points,color('mark'));
    if(gesture?.type==='box'){ctx.strokeStyle=color('new');ctx.lineWidth=1/view.scale;ctx.strokeRect(gesture.start.x,gesture.start.y,gesture.last.x-gesture.start.x,gesture.last.y-gesture.start.y);}
    const a=tool.anchor,b=tool.cursor;
    if(a&&b){
      if(tool.mode==='wire')stroke(route(a,b,vertical),color('new'));
      if(tool.mode==='line')stroke([a,b],color('new'));
      ctx.strokeStyle=color('new');
      if(tool.mode==='box')ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);
      if(tool.mode==='arc'){ctx.beginPath();ctx.arc(a.x,a.y,Math.hypot(a.x-b.x,a.y-b.y),Math.PI,2*Math.PI);ctx.stroke();}
    }
    if(keyboardPoint){
      const {x,y}=keyboardPoint,size=7/view.scale;
      stroke([{x:x-size,y},{x:x+size,y}],color('new'));
      stroke([{x,y:y-size},{x,y:y+size}],color('new'));
    }
    if(tool.mode==='place'&&b)drawRecord(ctx,{kind:'instance',symbol:p.symbol,id:'preview',props:'',rot:0,flip:0,...b},p.lib,ink,view.scale);
  },[drawn,size,view,p.skin,p.selection,p.lib,p.connectivity,p.net,p.changes,p.op,p.nodes,p.marks,p.proposed,before,previousScene,gesture,tool,vertical,p.symbol,keyboardPoint]);
  function point(e:{clientX:number;clientY:number}){const r=canvas.current!.getBoundingClientRect();return world(gesture?.type==='move'?gesture.view:view,{x:e.clientX-r.left,y:e.clientY-r.top});}
  function target(q:Point){let best:Point|undefined,d=8/view.scale;for(const pin of allPins){const n=Math.hypot(q.x-pin.x,q.y-pin.y);if(n<=d){d=n;best=pin;}}return {point:best??snap(q),pin:!!best};}
  function perform(fn:()=>void){try{fn();}catch(e){p.error(String(e));}}
  const commitOps=(ops:EditOp[])=>p.commit(edit(p.doc,ops,p.lib,p.path));
  function down(e:ReactPointer<HTMLCanvasElement>){
    if(e.button!==0&&e.button!==1)return;
    e.currentTarget.focus();e.currentTarget.setPointerCapture(e.pointerId);
    const q=point(e);
    setKeyboardPoint(null);
    const start=(type:Gesture['type'])=>setGesture({type,view,start:q,last:q,points:[q],screen:{x:e.clientX,y:e.clientY},add:e.shiftKey});
    if(space.current||e.button===1){autoFit.current=false;start('pan');return;}
    activate(q,e.shiftKey,start);
  }
  function activate(q:Point,extend:boolean,start:(type:Gesture['type'])=>void){
    const t=target(q),a=tool.anchor,b=t.point;
    perform(()=>{
      if(tool.mode==='pen'){start('pen');return;}
      if(tool.mode==='wire'){
        if(a){const pts=route(a,b,vertical);commitOps(pts.slice(1).map((v,i)=>({op:'add_wire',x1:pts[i]!.x,y1:pts[i]!.y,x2:v.x,y2:v.y})));}
        dispatch({type:'point',point:b,terminal:t.pin||hitTest(scene.items,b,3)?.kind==='wire'});return;
      }
      if(tool.mode==='place'){
        const sym=p.lib.get(p.symbol),base=(sym?.template.name||'X1').replace(/\d+$/,'')||'X';
        const names=new Set(instances(p.doc).map(nameOf));let n=1;while(names.has(base+n))n++;
        commitOps([{op:'add_instance',symbol:p.symbol,...b,props:{...sym?.template,name:base+n}}]);choose('select');return;
      }
      if(tool.mode==='text'||tool.mode==='pin'){setEntry({value:'',at:b,key:tool.mode==='pin'?'Pin name':'Text',pin:tool.mode==='pin'});return;}
      if(tool.mode==='arc'||tool.mode==='box'||tool.mode==='line'){
        if(a){const rec:SchRecord=tool.mode==='arc'?{kind:'arc',...a,r:Math.hypot(a.x-b.x,a.y-b.y),start:0,sweep:180,id:uid(),dirty:true,layer:4,props:''}:{kind:tool.mode,x1:a.x,y1:a.y,x2:b.x,y2:b.y,id:uid(),dirty:true,layer:4,props:''};
          p.commit(edit(p.doc,[{op:'replace_records',replacements:new Map(),additions:[rec]}],p.lib,p.path));}
        dispatch({type:'point',point:b});return;
      }
      if(tool.mode==='move'&&p.selection.length){if(a)p.commit(move(p.doc,p.selection,{x:b.x-a.x,y:b.y-a.y},p.lib));dispatch({type:'point',point:b});return;}
      const r=hitTest(scene.items,q,6/view.scale);
      if(!r){if(!extend)p.select([]);start('box');return;}
      if(r.kind==='wire'){const net=p.connectivity?.netOfWire(r.id);if(net)p.pickNet(net);}
      const ids=extend?p.selection.includes(r.id)?p.selection.filter(id=>id!==r.id):[...p.selection,r.id]:p.selection.includes(r.id)?p.selection:[r.id];
      p.select(ids);start('move');
    });
  }
  function drag(e:ReactPointer<HTMLCanvasElement>){
    const q=point(e);
    if(!gesture){if(tool.mode!=='select')dispatch({type:'hover',point:target(q).point});return;}
    if(gesture.type==='pan'){const dx=e.clientX-gesture.screen.x,dy=e.clientY-gesture.screen.y;setView(v=>({...v,x:v.x+dx,y:v.y+dy}));}
    setGesture({...gesture,last:q,screen:{x:e.clientX,y:e.clientY},points:gesture.type==='pen'?[...gesture.points,q]:gesture.points});
  }
  function release(e:ReactPointer<HTMLCanvasElement>){
    if(!gesture)return;
    const q=point(e),delta=snap({x:q.x-gesture.start.x,y:q.y-gesture.start.y});
    if(gesture.type==='move'&&(delta.x||delta.y))p.commit(move(p.doc,p.selection,delta,p.lib));
    if(gesture.type==='box'){const rect=bounds(q,gesture.start);p.select([...new Set([...(gesture.add?p.selection:[]),...scene.items.filter(it=>overlaps(it.box,rect)).map(it=>it.record.id)])]);}
    if(gesture.type==='pen'&&gesture.points.length>1){
      p.mark(gesture.points);
      const ids=new Set(p.selection);
      for(const point of gesture.points){const r=hitTest(scene.items,point,5/view.scale);if(r)ids.add(r.id);}
      p.select([...ids]);
    }
    setGesture(null);
  }
  function canvasKey(e:React.KeyboardEvent<HTMLCanvasElement>){
    if(e.ctrlKey||e.metaKey||e.altKey)return;
    const anchor=keyboardPoint??snap(world(view,{x:size.w/2,y:size.h/2}));
    if(e.key==='Enter'){e.preventDefault();activate(anchor,e.shiftKey,()=>{});return;}
    if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();
    const step=e.shiftKey?100:10;
    const q={x:anchor.x+(e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0),y:anchor.y+(e.key==='ArrowDown'?step:e.key==='ArrowUp'?-step:0)};
    setKeyboardPoint(q);dispatch({type:'hover',point:target(q).point});
    const at=screen(view,q);
    if(at.x<0||at.y<0||at.x>size.w||at.y>size.h)setView(v=>({...v,x:size.w/2-q.x*v.scale,y:size.h/2-q.y*v.scale}));
  }
  function finishEntry(){
    if(!entry)return;
    perform(()=>{if(entry.r)commitOps([{op:'set_prop',instance:nameOf(entry.r),key:entry.key,value:entry.value}]);
      else if(entry.pin){const {x,y}=entry.at;const rec:SchRecord={kind:'box',layer:5,x1:x-2.5,y1:y-2.5,x2:x+2.5,y2:y+2.5,id:uid(),dirty:true,props:property('dir=inout','name',entry.value)};p.commit(edit(p.doc,[{op:'replace_records',replacements:new Map(),additions:[rec]}],p.lib,p.path));}
      else commitOps([{op:'add_text',...entry.at,text:entry.value}]);choose('select');});
  }
  return <div ref={holder} className="canvas" style={{backgroundPosition:view.x+'px '+view.y+'px',backgroundSize:(view.scale*10*2**Math.max(0,Math.ceil(Math.log2(8/(view.scale*10)))))+'px '+(view.scale*10*2**Math.max(0,Math.ceil(Math.log2(8/(view.scale*10)))))+'px'}}>
    <canvas ref={canvas} tabIndex={0} data-testid="schematic-canvas" aria-label="Schematic editor" className="surface" style={{cursor:tool.mode==='select'?'default':'crosshair'}} onKeyDown={canvasKey} onPointerDown={down} onPointerMove={drag} onPointerUp={release} onPointerCancel={()=>setGesture(null)}
      onDoubleClick={e=>{const q=point(e),r=hitTest(scene.items,q,6/view.scale);if(r?.kind==='instance'){const a=attrs(r.props),key=['value','W','w','lab','name'].find(k=>k in a)??'value';setEntry({r,key,value:a[key]??'',at:q});}}}/>
    <div ref={palette} className="tools" aria-label="Drawing tools">{([['select','M4 2l4 16 3-6 6-3z','Select (Esc)'],['wire','M3 15h7V5h7 M2 14h2v2H2z M16 4h2v2h-2z','Wire (W)'],['place','M3 10h3l1-4 2 8 2-8 2 8 1-4h3','Insert symbol (I)'],['move','M10 2v16M2 10h16M7 5l3-3 3 3M7 15l3 3 3-3M5 7l-3 3 3 3M15 7l3 3-3 3','Move (M)'],['pen','M3 16l1-5 9-9 4 4-9 9zM11 4l4 4','Markup (P)']] as const).map(([m,icon,title])=><button key={m} aria-label={title} title={title} data-testid={'tool-'+m} aria-pressed={tool.mode===m} onClick={()=>m==='place'?p.insert():choose(m)}><svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d={icon}/></svg></button>)}</div>
    {entry&&<form className="inline-edit" style={{left:Math.max(4,Math.min(size.w-180,screen(view,entry.at).x)),top:Math.max(2,Math.min(size.h-64,screen(view,entry.at).y))}} onSubmit={e=>{e.preventDefault();finishEntry();}}><label>{entry.key}<input autoFocus autoComplete="off" value={entry.value} onKeyDown={e=>{if(e.key==='Escape')setEntry(null);}} onChange={e=>setEntry({...entry,value:e.target.value})}/></label></form>}
    {tool.mode!=='select'&&<div className="toolhint">{tool.mode==='wire'?'Wire · click endpoints · Tab turns elbow · Esc finishes':tool.mode+' · Esc cancels'}</div>}
  </div>;
}
