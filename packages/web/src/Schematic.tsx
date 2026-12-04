import { useEffect, useLayoutEffect, useMemo, useRef, useState, useImperativeHandle, type Ref, type PointerEvent as ReactPointer } from 'react';
import type { Connectivity, EditOp, InstanceRecord, SchDocument, SchRecord } from './coreAdapter';
import { engineering } from './waves';
import { attrs, property } from './attrs';
import { annotationFont, bounds, fit, overlaps, placeLabel, screen, world, zoom, orient, type Bounds, type Point, type View } from './geometry';
import { RenderCache } from './renderCache';
import { buildScene, drawRecord, hitRecords, union } from './scene';
import { copyRecords, edit, instances, nameOf, paste, shift, uid, type Library } from './model';
import { initialTool, modify, prompt, transition, wirePreview, type Action, type Effect, type Mode, type Modifier, type Placement, type Target } from './tools';
import { addPath, ends, onWire, relocate, snapTarget, occupiedPins, type SnapSite } from './wiring';

export interface EditorOptions { grid:number; snap:number; gravity:number; wheel:string; symbol:string; wire:string; pin:string; label:string; text:string }
export interface CanvasStatus {mode:Mode;placement?:Placement;vertical?:boolean;prompt:string;mouse:string;point?:Point;delta?:Point;net?:string}
export interface CanvasHandle {
  choose(m:Mode,p?:Placement,ids?:string[]):void; escape():void; repeat():void; elbow():void; fit():void; focus():void; selectAll():void;
  zoom(factor:number):void; pan(x:number,y:number):void; locate(ids:string[]):void; worldToScreen(p:Point):Point
}
interface Props {
  ref?:Ref<CanvasHandle>; doc:SchDocument; lib:Library; path:string; skin:string; selection:string[]; select(ids:string[]):void;
  commit(d:SchDocument):boolean; error(msg:string):void; connectivity?:Connectivity; options:EditorOptions; status(s:CanvasStatus):void;
  net:string; highlights:Record<string,string>; changes:EditOp[]; proposed:boolean; before?:SchDocument;
  op:Record<string,Record<string,number>>; nodes?:Record<string,number>; marks:Point[][]; mark(p:Point[]):void;
  properties(ids:string[]):void; descend(id:string):void; clipboard:SchRecord[]; remember(records:SchRecord[]):void;
  context(at:Target):void; repeatView():void; clearViewRepeat():void;
}

function drawGrid(ctx:CanvasRenderingContext2D,view:View,w:number,h:number,step:number,minor:string,major:string) {
  if(step<=0)return;
  const draw=(spacing:number,ink:string,r:number)=>{
    if(spacing<5)return;
    ctx.fillStyle=ink;
    for(let x=((view.x%spacing)+spacing)%spacing;x<w;x+=spacing)
      for(let y=((view.y%spacing)+spacing)%spacing;y<h;y+=spacing)ctx.fillRect(Math.round(x)-r/2,Math.round(y)-r/2,r,r);
  };
  draw(view.scale*step,minor,1);
  draw(view.scale*step*5,major,1.7);
}
function placedRecords(mode:Mode,draft:Placement,point:Point,grid:number,lib:Library,path:string):SchRecord[] {
  const {rot,flip,symbol,props}=draft;
  if(mode==='text')return [{kind:'text',id:'preview',...point,rot,flip,props:'',text:draft.text??'',hsize:.3,vsize:.3}];
  if(mode==='pin'&&path.endsWith('.sym'))return [{kind:'box',id:'preview',layer:5,x1:point.x-2.5,y1:point.y-2.5,x2:point.x+2.5,y2:point.y+2.5,
    props:property(property('','dir',props.dir??'inout'),'name',draft.names?.[draft.index??0]??'')}];
  const name=draft.names?.[draft.index??0];
  const attributes=Object.entries({...props,...(name?{lab:name}:{})}).reduce((p,[k,v])=>property(p,k,v),'');
  const box=buildScene({records:[{kind:'instance',id:'preview',symbol,rot,flip,x:0,y:0,props:attributes}],trailing:''},lib).fitBox;
  const step=grid||10;
  const spacingX=Math.ceil(((box?box.right-box.left:40)+step)/step)*step;
  const spacingY=Math.ceil(((box?box.bottom-box.top:40)+step)/step)*step;
  return Array.from({length:draft.rows*draft.columns},(_,i):InstanceRecord=>({
    kind:'instance',id:'preview'+i,symbol,rot,flip,props:attributes,x:point.x+(i%draft.columns)*spacingX,y:point.y+Math.floor(i/draft.columns)*spacingY
  }));
}

export function Schematic(p:Props) {
  const canvas=useRef<HTMLCanvasElement>(null),holder=useRef<HTMLDivElement>(null);
  const [size,setSize]=useState({w:500,h:400}),[view,setView]=useState({x:250,y:200,scale:1});
  const current=useRef(initialTool),[tool,setTool]=useState(initialTool),gesture=tool.gesture;
  const pick=useRef(p.selection);pick.current=p.selection;
  const paintCache=useRef<RenderCache|null>(null),pointer=useRef<number|null>(null);
  const space=useRef({down:false,used:false}),autoFit=useRef(true);
  const scene=useMemo(()=>buildScene(p.doc,p.lib),[p.doc,p.lib]);
  const segments=useMemo(()=>p.doc.records.filter(r=>r.kind==='wire'),[p.doc]);
  const allPins=useMemo(()=>occupiedPins(p.doc,p.lib),[p.doc,p.lib]);
  const sites=useMemo<SnapSite[]>(()=>[
    ...allPins.map(pin=>({...pin,kind:'pin' as const,instance:pin.id,net:p.connectivity?.netOfPin(pin.id,pin.name)})),
    ...segments.flatMap(w=>ends(w).map(pt=>({...pt,kind:'end' as const,wire:w.id,net:p.connectivity?.netOfWire(w.id)})))
  ],[allPins,segments,p.connectivity]);
  const contacts=useMemo(()=>{
    const counts=new Map<string,{point:Point;count:number}>();
    for(const pin of allPins){
      const key=pin.x+','+pin.y,prior=counts.get(key);
      counts.set(key,{point:pin,count:(prior?.count??0)+1});
    }
    return [...counts.values()].filter(({point,count})=>count>1||segments.some(w=>onWire(point,w))).map(({point})=>point);
  },[allPins,segments]);
  const previousScene=useMemo(()=>p.before?buildScene(p.before,p.lib):undefined,[p.before,p.lib]);
  const before=useMemo(()=>p.before?new Map(instances(p.before).map(r=>[nameOf(r),attrs(r.props)])):new Map(),[p.before]);
  function frame(box=scene.fitBox,limit=4) {
    const el=holder.current;if(!el?.clientWidth||!el.clientHeight)return;
    const v=fit(box,el.clientWidth,el.clientHeight,0,limit);
    setView(v);
  }
  const fitPage=()=>{autoFit.current=true;frame();};
  const focus=()=>canvas.current?.focus({preventScroll:true});
  function select(ids:string[]){pick.current=ids;p.select(ids);}
  function update(a:Action){
    const [next,effects]=transition(current.current,a,pick.current);
    current.current=next;setTool(next);
    try{for(const effect of effects)apply(effect);}catch(error){p.error(String(error));}
  }
  useImperativeHandle(p.ref,()=>({
    choose(mode,placement,ids){focus();if(ids)select(ids);update({type:'choose',mode,placement});},
    escape(){update({type:'escape'});},repeat(){update({type:'repeat'});},elbow(){update({type:'elbow'});},fit:fitPage,focus,
    selectAll(){select(scene.items.map(it=>it.record.id));},
    zoom(factor){autoFit.current=false;setView(v=>zoom(v,{x:size.w/2,y:size.h/2},factor));},
    pan(x,y){autoFit.current=false;setView(v=>({...v,x:v.x+x,y:v.y+y}));},
    locate(ids){const box=scene.items.filter(it=>ids.includes(it.record.id)).reduce<Bounds|null>((b,it)=>union(b,it.box),null);
      if(box){autoFit.current=false;frame(box,Math.min(4,Math.max(view.scale,1.2)));}},
    worldToScreen(pt){const q=screen(view,pt),rect=canvas.current!.getBoundingClientRect();return {x:q.x+rect.left,y:q.y+rect.top};}
  }));
  useLayoutEffect(()=>{const el=holder.current!;const ob=new ResizeObserver(()=>setSize({w:el.clientWidth,h:el.clientHeight}));ob.observe(el);return ()=>ob.disconnect();},[]);
  useLayoutEffect(()=>{update({type:'reset'});fitPage();},[p.path]);
  useLayoutEffect(()=>{if(autoFit.current)frame();},[p.lib,size.w,size.h]);
  useEffect(()=>{
    const el=canvas.current!;
    const wheel=(e:WheelEvent)=>{
      autoFit.current=false;e.preventDefault();
      const r=el.getBoundingClientRect(),q={x:e.clientX-r.left,y:e.clientY-r.top},unit=e.deltaMode===1?16:1;
      const trackpad=e.deltaMode===0&&(e.deltaX!==0||Math.abs(e.deltaY)<50||!Number.isInteger(e.deltaY));
      const magnify=e.ctrlKey||e.metaKey||p.options.wheel==='zoom'||p.options.wheel==='auto'&&!trackpad;
      setView(v=>magnify?zoom(v,q,Math.exp(Math.max(-1,Math.min(1,-e.deltaY*.005*unit)))):{...v,x:v.x-(e.shiftKey?e.deltaY:e.deltaX)*unit,y:v.y-(e.shiftKey?0:e.deltaY)*unit});
    };
    el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);
  },[p.options.wheel]);
  useEffect(()=>{
    const down=(e:KeyboardEvent)=>{
      if(e.code==='Space'&&!e.ctrlKey&&!e.metaKey&&!e.altKey&&!((e.target as Element|null)?.closest?.('input,textarea,select,button,dialog,[contenteditable]'))){
        e.preventDefault();if(!e.repeat)space.current={down:true,used:false};
      }
    };
    const up=(e:KeyboardEvent)=>{
      if(e.code!=='Space'||!space.current.down)return;
      if(!space.current.used)p.repeatView();
      space.current={down:false,used:false};
    };
    const blur=()=>{space.current={down:false,used:false};pointer.current=null;update({type:'cancel'});};
    window.addEventListener('keydown',down);window.addEventListener('keyup',up);window.addEventListener('blur',blur);
    return()=>{window.removeEventListener('keydown',down);window.removeEventListener('keyup',up);window.removeEventListener('blur',blur);};
  });
  useLayoutEffect(()=>{
    const at=current.current.cursor,r=canvas.current?.getBoundingClientRect();
    if(at&&r&&!current.current.gesture)update({type:'hover',at:target({clientX:r.left+at.screen.x,clientY:r.top+at.screen.y})});
  },[view,p.options.snap,p.options.gravity]);
  const dragAnchor=gesture?.moved&&gesture.kind==='stretch'&&gesture.modifier==='replace'?gesture.start.point:undefined;
  const transferAnchor=tool.anchor&&['stretch','move','copy','paste'].includes(tool.mode)?tool.anchor:undefined;
  const anchor=dragAnchor??transferAnchor,cursor=tool.cursor?.point;
  const dragDelta=anchor&&cursor?{x:cursor.x-anchor.x,y:cursor.y-anchor.y}:undefined;
  const drawn=useMemo(()=>{
    if(!dragDelta)return scene;
    const mode=dragAnchor?'stretch':tool.mode;
    if(mode!=='stretch'&&mode!=='move')return scene;
    let i=0;
    return buildScene(relocate(p.doc,dragAnchor?gesture!.ids:tool.ids??p.selection,mode,dragDelta,p.lib,()=>':preview-'+i++),p.lib);
  },[scene,dragDelta?.x,dragDelta?.y,tool.mode,tool.ids,gesture?.ids,dragAnchor,p.selection]);
  useLayoutEffect(()=>{
    const at=tool.cursor,origin=anchor??tool.vertices?.at(-1)??tool.anchor??(gesture?.moved?gesture.start.point:undefined);
    p.status({mode:tool.mode,placement:tool.placement,vertical:tool.vertical,prompt:prompt(tool),
      mouse:gesture?.kind==='pan'?'Pan view':tool.mode==='wire'||tool.mode==='bus'?'L Vertex · M Pan · R Elbow':
        tool.placement?'L Place · M Pan · R Rotate':tool.mode==='select'?'L Select/drag · M Pan · R Menu/zoom':
          'L Pick point · M Pan · R Menu/zoom',
      point:at?.point,delta:origin&&at?{x:at.point.x-origin.x,y:at.point.y-origin.y}:undefined,net:at?.net});
  },[tool]);
  useLayoutEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d');if(!ctx)return;
    const pixel=window.devicePixelRatio||1;
    const w=size.w,h=size.h;
    if(el.width!==Math.round(w*pixel)||el.height!==Math.round(h*pixel)){el.width=Math.round(w*pixel);el.height=Math.round(h*pixel);}
    ctx.setTransform(pixel,0,0,pixel,0,0);ctx.clearRect(0,0,w,h);
    const css=getComputedStyle(el),color=(v:string)=>css.getPropertyValue('--s-'+v).trim();
    const ink={ink:p.options.symbol,wire:p.options.wire,text:p.options.text,mark:color('mark'),pin:p.options.pin,label:p.options.label};
    drawGrid(ctx,view,w,h,p.options.grid,color('dots'),color('grid'));
    const extent=bounds(world(view,{x:0,y:0}),world(view,{x:w,y:h})),sel=new Set(p.selection);
    paintCache.current??=new RenderCache();
    paintCache.current.paint(ctx,drawn,p.lib,ink,JSON.stringify([p.skin,ink]),view,w,h,pixel);
    ctx.translate(view.x,view.y);ctx.scale(view.scale,view.scale);
    const occupied=drawn.items.filter(it=>overlaps(extent,it.box)).map(it=>it.box);
    const proposals:{anchor:Bounds;old:string;value?:string}[]=[],annotations:{anchor:Bounds;text:string}[]=[];
    if(p.proposed&&previousScene&&p.changes.length){
      const removed=new Set(p.changes.flatMap(op=>op.op==='delete'||op.op==='move'?op.ids:[]));
      for(const it of previousScene.items)if(removed.has(it.record.id)&&overlaps(extent,it.box)){
        occupied.push(it.box);
        ctx.save();ctx.globalAlpha=.55;ctx.setLineDash([4/view.scale,3/view.scale]);
        drawRecord(ctx,it.record,p.lib,{ink:color('ref'),wire:color('ref'),text:color('ref'),mark:color('ref')},view.scale);ctx.restore();
      }
    }
    const netIds=new Map<string,string>();
    for(const n of p.connectivity?.nets??[]){
      const ink=p.highlights[n.name]??(n.name===p.net?'#f5cd66':undefined);
      if(ink)for(const id of [...n.wireIds,...n.pins.map(pin=>pin.instanceId)])netIds.set(id,ink);
    }
    const hovered=tool.cursor?.hits[0];
    for(const {record:r,box:b} of drawn.items){
      if(!overlaps(extent,b))continue;
      if(r.id!==hovered&&!sel.has(r.id)&&!p.changes.length&&!netIds.has(r.id)&&!(r.kind==='instance'&&(p.op[nameOf(r)]||p.op[nameOf(r).toLowerCase()])))continue;
      const changes=p.changes.filter(op=>op.op==='set_prop'&&r.kind==='instance'&&(op.instance===r.id||op.instance===nameOf(r)));
      const changed=changes.length||p.changes.some(op=>('ids' in op&&op.ids.includes(r.id))||(op.op==='add_instance'&&r.kind==='instance'&&r.x===op.x&&r.y===op.y)||(op.op==='add_wire'&&r.kind==='wire'&&r.x1===op.x1&&r.y1===op.y1&&r.x2===op.x2&&r.y2===op.y2));
      const highlight=netIds.get(r.id);
      if(highlight&&r.kind==='wire')drawRecord(ctx,r,p.lib,{...ink,wire:highlight},view.scale);
      if(sel.has(r.id)||changed||r.id===hovered||highlight&&r.kind==='instance'){
        const pad=4/view.scale;
        occupied.push({left:b.left-pad,top:b.top-pad,right:b.right+pad,bottom:b.bottom+pad});
        ctx.save();ctx.strokeStyle=changed?color('mark'):sel.has(r.id)?'#fff':r.id===hovered?'#ffe465':highlight!;
        ctx.lineWidth=1/view.scale;
        if(!sel.has(r.id)||changed)ctx.setLineDash([4/view.scale,3/view.scale]);
        if(r.kind==='wire'){
          ctx.beginPath();ctx.moveTo(r.x1,r.y1);ctx.lineTo(r.x2,r.y2);ctx.stroke();
        }else ctx.strokeRect(b.left-pad,b.top-pad,b.right-b.left+2*pad,b.bottom-b.top+2*pad);
        ctx.restore();
      }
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
    for(const [x,y] of p.connectivity?.junctions??[]){ctx.beginPath();ctx.arc(x,y,3/view.scale,0,Math.PI*2);ctx.fill();}
    for(const contact of contacts){ctx.beginPath();ctx.arc(contact.x,contact.y,2.5/view.scale,0,Math.PI*2);ctx.fill();}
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
    if(gesture?.kind==='pen')stroke(gesture.points,color('mark'));
    if(gesture?.moved&&(gesture.kind==='box'||gesture.kind==='zoom')||tool.mode==='zoom'&&tool.anchor&&tool.cursor){
      const a=gesture?.start.raw??tool.anchor!,b=gesture?.last.raw??tool.cursor!.raw;
      ctx.save();ctx.strokeStyle='#fff';ctx.lineWidth=1/view.scale;
      if(b.x<a.x)ctx.setLineDash([4/view.scale,3/view.scale]);
      ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);ctx.restore();
    }

    const a=tool.anchor,b=tool.cursor?.point;
    if(tool.mode==='wire'||tool.mode==='bus'){
      const preview=wirePreview(tool);
      if(preview.length>1){stroke(preview,ink.wire);if(tool.mode==='bus'){ctx.lineWidth=3/view.scale;ctx.stroke();}}
    }
    if(a&&b){
      if(tool.mode==='line')stroke([a,b],color('new'));
      ctx.strokeStyle=color('new');ctx.lineWidth=1/view.scale;
      if(tool.mode==='box')ctx.strokeRect(a.x,a.y,b.x-a.x,b.y-a.y);
      if(tool.mode==='arc'){ctx.beginPath();ctx.arc(a.x,a.y,Math.hypot(a.x-b.x,a.y-b.y),Math.PI,2*Math.PI);ctx.stroke();}
    }
    ctx.save();ctx.globalAlpha=.72;
    if(tool.placement&&b)for(const r of placedRecords(tool.mode,tool.placement,b,p.options.grid,p.lib,p.path))drawRecord(ctx,r,p.lib,ink,view.scale);
    if(dragDelta&&(tool.mode==='copy'||tool.mode==='paste')){
      const records=tool.mode==='paste'?p.clipboard:copyRecords(p.doc,tool.ids??[]);
      for(const r of records)drawRecord(ctx,shift(r,dragDelta.x,dragDelta.y),p.lib,ink,view.scale);
    }
    ctx.restore();
    if(b&&(tool.mode!=='select'||dragAnchor||tool.cursor?.snapped!=='grid')){
      const r=(tool.cursor?.snapped==='grid'?3:5)/view.scale;
      ctx.strokeStyle=tool.cursor?.snapped==='grid'?'#e2e5e5':'#ffe465';
      ctx.lineWidth=1/view.scale;
      const marker=tool.cursor?.contact??b;
      ctx.strokeRect(marker.x-r,marker.y-r,r*2,r*2);
    }
  },[drawn,size,view,p.skin,p.options,p.selection,p.lib,p.connectivity,p.net,p.highlights,p.changes,p.op,p.nodes,p.marks,p.proposed,before,previousScene,tool,p.clipboard,contacts]);

  function target(e:{clientX:number;clientY:number}):Target {
    const rect=canvas.current!.getBoundingClientRect(),at={x:e.clientX-rect.left,y:e.clientY-rect.top},raw=world(view,at);
    const state=current.current,tolerance=6/view.scale;
    const hits=hitRecords(scene.items,raw,tolerance),instance=hits.find(r=>r.kind==='instance');
    const draft=state.placement,def=draft&&p.lib.get(draft.symbol);
    const offsets=draft&&state.mode==='place'?def?.pins.map(pin=>orient(pin,draft.rot,draft.flip)):[];
    const relocating=state.anchor&&['stretch','move','copy'].includes(state.mode)?state.ids:
      state.gesture?.moved&&state.gesture.kind==='stretch'?state.gesture.ids:undefined;
    const filtered=relocating?sites.filter(s=>!relocating.includes(s.instance??s.wire??'')):sites;
    const edges=relocating?segments.filter(w=>!relocating.includes(w.id)):segments;
    const t=snapTarget(raw,p.options.snap,p.options.gravity/view.scale,filtered,edges,state.mode==='label',offsets);
    const wire=t.wire??hits.find(r=>r.kind==='wire')?.id;
    return {raw,point:t.point,contact:t.contact,screen:at,hits:hits.map(r=>r.id),instance:instance?.id,wire,terminal:t.kind!=='grid',snapped:t.kind,
      net:t.site?.net??(wire?p.connectivity?.netOfWire(wire):undefined)};
  }
  function apply(effect:Effect){
    if(['wire','place','objects','draw','mark'].includes(effect.type))p.clearViewRepeat();
    switch(effect.type){
      case 'select':select(effect.ids);break;
      case 'context':p.context(effect.at);break;
      case 'pan':
        autoFit.current=false;setView(v=>({...v,x:v.x+effect.delta.x,y:v.y+effect.delta.y}));break;
      case 'mark':{
        p.mark(effect.points);
        select([...new Set([...pick.current,...effect.points.flatMap(pt=>hitRecords(scene.items,pt,5/view.scale).slice(0,1).map(r=>r.id))])]);break;
      }
      case 'rectangle':{
        const {mode,a,b,modifier}=effect,rect=bounds(a,b);
        if(mode==='zoom'){autoFit.current=false;frame(rect,24);break;}
        const ids=scene.items.filter(({box})=>b.x<a.x?overlaps(box,rect):
          box.left>=rect.left&&box.right<=rect.right&&box.top>=rect.top&&box.bottom<=rect.bottom).map(it=>it.record.id);
        select(modify(pick.current,ids,modifier));break;
      }
      case 'wire':p.commit(addPath(p.doc,effect.points,effect.wide));break;
      case 'draw':{
        const {mode,a,b}=effect;
        const common={id:uid(),layer:4,props:'',dirty:true};
        const record:SchRecord=mode==='arc'?{kind:mode,...common,...a,r:Math.hypot(a.x-b.x,a.y-b.y),start:0,sweep:180}
          :{kind:mode,...common,x1:a.x,y1:a.y,x2:b.x,y2:b.y};
        p.commit({...p.doc,records:[...p.doc.records,record]});break;
      }
      case 'place':{
        const records=placedRecords(effect.mode,effect.placement,effect.point,p.options.grid,p.lib,p.path);
        const ops=records.flatMap<EditOp>(r=>r.kind==='instance'?[{op:'add_instance',symbol:r.symbol,x:r.x,y:r.y,rot:r.rot,flip:r.flip,props:attrs(r.props)}]:[]);
        const doc=ops.length?edit(p.doc,ops,p.lib,p.path):{...p.doc,records:[...p.doc.records,...records.map(r=>({...r,id:uid(),dirty:true}))]};
        p.commit(doc);break;
      }
      case 'objects':{
        const {ids,mode,delta}=effect;
        if(mode==='properties'){p.properties(ids);break;}
        if(mode==='descend'){p.descend(ids[0]!);break;}
        if(mode==='delete'){if(p.commit(edit(p.doc,[{op:'delete',ids}],p.lib,p.path)))select([]);break;}
        if(mode==='copy'||mode==='paste'){
          const source=mode==='copy'?copyRecords(p.doc,ids):p.clipboard;
          if(source.length&&delta){
            const result=paste(p.doc,source,delta.x,delta.y);
            if(p.commit(result.doc)&&mode==='copy')p.remember(source);
          }
          break;
        }
        p.commit(relocate(p.doc,ids,mode,delta??{x:0,y:0},p.lib));break;
      }
    }
  }
  function pointerEvent(type:'down'|'hover'|'up'|'double',e:ReactPointer<HTMLCanvasElement>){
    const modifier:Modifier=e.ctrlKey||e.metaKey?'remove':e.shiftKey?'add':'replace';
    if(type==='down'){
      if(e.button<0||e.button>2||pointer.current!==null)return;
      focus();pointer.current=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId);
      if(space.current.down)space.current.used=true;
    }
    if(type==='up'){
      if(pointer.current!==e.pointerId)return;
      pointer.current=null;
    }
    update({type,at:target(e),button:e.button,modifier,pan:space.current.down,shift:e.shiftKey});
  }
  function cancel(){if(pointer.current!==null){pointer.current=null;update({type:'cancel'});}}
  return <div ref={holder} className="canvas">
    <canvas ref={canvas} tabIndex={0} data-testid="schematic-canvas" aria-label="Schematic editor" className="surface"
      style={{cursor:tool.mode==='select'?'default':'crosshair'}}
      onPointerDown={e=>{autoFit.current=false;pointerEvent('down',e);}} onPointerMove={e=>pointerEvent('hover',e)} onPointerUp={e=>pointerEvent('up',e)}
      onPointerCancel={cancel} onLostPointerCapture={cancel} onPointerLeave={()=>update({type:'leave'})}
      onDoubleClick={e=>update({type:'double',at:target(e),shift:e.shiftKey})} onContextMenu={e=>e.preventDefault()}/>
  </div>;
}
