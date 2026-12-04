import { route, type Point } from './geometry';

export type Mode = 'select'|'wire'|'bus'|'place'|'label'|'pin'|'text'|'stretch'|'move'|'copy'|'paste'|'rotate'|'flip-x'|'flip-y'|'properties'|'delete'|'descend'|'zoom'|'pen'|'line'|'box'|'arc';
export type Orientation = {rot:0|1|2|3;flip:0|1};
export type Placement = Orientation & {symbol:string; props:Record<string,string>; rows:number; columns:number; names?:string[]; index?:number; text?:string};
export type Modifier = 'replace'|'add'|'remove';
export type Target = {raw:Point; point:Point; contact?:Point; screen:Point; hits:string[]; terminal:boolean; snapped?:'pin'|'end'|'wire'|'grid'; net?:string; instance?:string; wire?:string};
type Gesture = {start:Target; last:Target; button:number; kind:'pan'|'zoom'|'box'|'stretch'|'point'|'pen'; modifier:Modifier; ids:string[]; moved:boolean; points:Point[]};
type Cycle = {at:Point; hits:string[]; index:number};
type Armed = {mode:Mode; placement?:Placement; vertical?:boolean};
export type ToolState = Armed & {cursor?:Target; anchor?:Point; ids?:string[]; vertices?:Point[]; cuts?:number[]; last?:Armed; gesture?:Gesture; cycle?:Cycle};
export type Effect =
  | {type:'select';ids:string[]}
  | {type:'wire';points:Point[];wide:boolean}
  | {type:'place';mode:Mode;point:Point;placement:Placement}
  | {type:'objects';mode:Mode;ids:string[];delta?:Point}
  | {type:'draw';mode:'line'|'box'|'arc';a:Point;b:Point}
  | {type:'rectangle';mode:'box'|'zoom';a:Point;b:Point;modifier:Modifier}
  | {type:'pan';delta:Point}
  | {type:'mark';points:Point[]}
  | {type:'context';at:Target};
export type Action =
  | ({type:'choose'} & Armed)
  | {type:'escape'|'repeat'|'cancel'|'leave'|'reset'|'elbow'}
  | {type:'hover'|'down'|'up'|'double';at:Target;button?:number;modifier?:Modifier;pan?:boolean;shift?:boolean};
export const initialTool:ToolState={mode:'select'};
const wire=(m:Mode)=>m==='wire'||m==='bus';
const transfer=(m:Mode)=>m==='stretch'||m==='move'||m==='copy'||m==='paste';
const object=(m:Mode)=>m==='rotate'||m==='flip-x'||m==='flip-y'||m==='properties'||m==='delete'||m==='descend';
const shape=(m:Mode):m is 'line'|'box'|'arc'=>m==='line'||m==='box'||m==='arc';
const same=(a:Point,b:Point)=>a.x===b.x&&a.y===b.y;
const delta=(a:Point,b:Point)=>({x:b.x-a.x,y:b.y-a.y});
export function turn(value:Orientation, mode:'rotate'|'flip-x'|'flip-y'):Orientation {
  const {rot,flip}=value;
  return {rot:((mode==='rotate'?rot+1:mode==='flip-x'?4-rot:6-rot)%4) as Orientation['rot'],flip:mode==='rotate'?flip:flip?0:1};
}
export function modify(ids:string[],hits:string[],modifier:Modifier) {
  if(modifier==='replace')return hits;
  return modifier==='add'?[...new Set([...ids,...hits])]:ids.filter(id=>!hits.includes(id));
}
const save=(s:ToolState):Armed=>({mode:s.mode,placement:s.placement,vertical:s.vertical});
export function wirePreview(s:ToolState, at=s.cursor):Point[] {
  const points=s.vertices??[];
  return points.length&&at?[...points,...route(points.at(-1)!,at.point,s.vertical).slice(1)]:points;
}
export function transition(s:ToolState,a:Action,selection:string[]):[ToolState,Effect[]] {
  const result=(next:ToolState,...effects:Effect[]):[ToolState,Effect[]]=>[next,effects];
  function arm(armed:Armed):[ToolState,Effect[]] {
    if(object(armed.mode)&&selection.length)return result({...initialTool,cursor:s.cursor,last:armed},{type:'objects',mode:armed.mode,ids:selection});
    return result({...armed,cursor:s.cursor,last:armed.mode==='select'?s.last:armed});
  }
  if(a.type==='choose')return arm({mode:a.mode,placement:a.placement,vertical:a.vertical});
  if(a.type==='repeat')return s.last?arm(s.last):result(s);
  if(a.type==='reset')return result(initialTool);
  if(a.type==='elbow')return wire(s.mode)?result({...s,vertical:!s.vertical,last:{...save(s),vertical:!s.vertical}}):result(s);
  if(a.type==='cancel')return result({...s,gesture:undefined});
  if(a.type==='leave')return result(s.gesture?s:{...s,cursor:undefined});
  if(a.type==='escape'){
    if(s.gesture)return result({...s,gesture:undefined});
    if(s.vertices?.length){
      const cut=s.cuts?.at(-1)??0;
      return result({...s,vertices:cut?s.vertices.slice(0,cut):undefined,cuts:s.cuts?.slice(0,-1)});
    }
    if(s.anchor)return result({...s,anchor:undefined,ids:undefined});
    if(s.mode!=='select')return result({...initialTool,last:s.last,cursor:s.cursor});
    return result({...s,cycle:undefined},{type:'select',ids:[]});
  }
  if(!('at' in a))return result(s);
  const at=a.at,button=a.button??0,modifier=a.modifier??'replace',g=s.gesture;
  if(a.type==='down'){
    let kind:Gesture['kind']='point';
    if(a.pan||button===1)kind='pan';
    else if(button===2)kind='zoom';
    else if(s.mode==='zoom')kind='zoom';
    else if(s.mode==='pen')kind='pen';
    else if(s.mode==='select')kind=at.hits.length?'stretch':'box';
    const ids=at.hits.some(id=>selection.includes(id))?selection:[at.hits[0]!].filter(Boolean);
    return result({...s,cursor:at,gesture:{start:at,last:at,kind,button,modifier,ids,moved:false,points:[at.raw]}});
  }
  const moved=!!g&&(g.moved||Math.hypot(at.screen.x-g.start.screen.x,at.screen.y-g.start.screen.y)>4);
  if(a.type==='hover'){
    if(!g)return result({...s,cursor:at});
    const next={...s,cursor:at,gesture:{...g,last:at,moved,points:g.kind==='pen'?[...g.points,at.raw]:g.points}};
    return g.kind==='pan'?result(next,{type:'pan',delta:delta(g.last.screen,at.screen)}):result(next);
  }
  const next={...s,cursor:at,gesture:undefined};
  if(a.type==='double'){
    if(wire(s.mode)&&s.vertices?.length)return finishWire(next,at);
    if(s.mode==='select'&&at.instance)return result(next,{type:'select',ids:[at.instance]},{type:'objects',mode:a.shift?'descend':'properties',ids:[at.instance]});
    return result(next);
  }
  if(!g)return result(s);
  if(g.kind==='pan')return result(next,{type:'pan',delta:delta(g.last.screen,at.screen)});
  if(g.kind==='pen')return moved?result(next,{type:'mark',points:[...g.points,at.raw]}):result(next);
  if(g.kind==='zoom'&&moved)return result({...next,mode:s.mode==='zoom'?'select':s.mode},{type:'rectangle',mode:'zoom',a:g.start.raw,b:at.raw,modifier:g.modifier});
  if(g.button===2){
    if(wire(s.mode))return transition(next,{type:'elbow'},selection);
    if(s.placement&&s.mode!=='text'){
      const placement={...s.placement,...turn(s.placement,'rotate')};
      return result({...next,placement,last:{...save(s),placement}});
    }
    // The menu acts on the selection, so the object under the pointer must be in it.
    return result(next,...(g.ids.length?[{type:'select' as const,ids:g.ids}]:[]),{type:'context',at});
  }
  if(g.kind==='zoom'){
    if(s.anchor)return result({...next,anchor:undefined,mode:'select'},{type:'rectangle',mode:'zoom',a:s.anchor,b:at.raw,modifier:g.modifier});
    return result({...next,anchor:at.raw});
  }
  if(s.mode==='select'){
    if(moved&&g.kind==='box')return result({...next,cycle:undefined},{type:'rectangle',mode:'box',a:g.start.raw,b:at.raw,modifier:g.modifier});
    if(moved&&g.kind==='stretch'&&g.modifier==='replace')return result({...next,cycle:undefined,last:{mode:'stretch'}},{type:'select',ids:g.ids},{type:'objects',mode:'stretch',ids:g.ids,delta:delta(g.start.point,at.point)});
    const hits=at.hits,cycle=s.cycle,repeat=cycle&&Math.hypot(at.screen.x-cycle.at.x,at.screen.y-cycle.at.y)<=4&&hits.join()===cycle.hits.join();
    const index=repeat&&g.modifier==='replace'?(cycle.index+1)%Math.max(1,hits.length):0;
    return result({...next,cycle:{at:at.screen,hits,index}},{type:'select',ids:modify(selection,hits.slice(index,index+1),g.modifier)});
  }
  if(wire(s.mode)){
    if(!s.vertices?.length)return result({...next,vertices:[at.point]});
    if(at.terminal&&!same(s.vertices.at(-1)!,at.point))return finishWire(next,at);
    const vertices=wirePreview(s,at);
    return vertices.length===s.vertices.length?result(next):result({...next,vertices,cuts:[...(s.cuts??[]),s.vertices.length]});
  }
  if(transfer(s.mode)){
    if(s.anchor)return result({...next,anchor:undefined,ids:undefined},{type:'objects',mode:s.mode,ids:s.ids??selection,delta:delta(s.anchor,at.point)});
    const ids=s.mode==='paste'?[]:selection.length?selection:at.hits.slice(0,1);
    if(!ids.length&&s.mode!=='paste')return result(next);
    return result({...next,anchor:at.point,ids},...(selection.length||s.mode==='paste'?[]:[{type:'select' as const,ids}]));
  }
  if(object(s.mode)){
    const id=s.mode==='descend'?at.instance:at.hits[0];
    return id?result({...next,mode:'select'},{type:'select',ids:[id]},{type:'objects',mode:s.mode,ids:[id]}):result(next);
  }
  if(shape(s.mode))return s.anchor?result({...next,anchor:undefined},{type:'draw',mode:s.mode,a:s.anchor,b:at.point}):result({...next,anchor:at.point});
  if(s.placement&&(s.mode!=='label'||at.snapped==='wire'||at.snapped==='end')){
    const placement={...s.placement,index:((s.placement.index??0)+1)%Math.max(1,s.placement.names?.length??0)};
    return result({...next,placement},{type:'place',mode:s.mode,point:at.point,placement:s.placement});
  }
  return result(next);
}
function finishWire(s:ToolState,at:Target):[ToolState,Effect[]] {
  const points=wirePreview(s,at),next={...s,vertices:undefined,cuts:undefined,anchor:undefined};
  return [next,points.length>1?[{type:'wire',points,wide:s.mode==='bus'}]:[]];
}
export function prompt(s:ToolState) {
  if(wire(s.mode))return s.vertices?.length?'Point at the next wire vertex or endpoint':'Point at the first wire vertex';
  if(transfer(s.mode))return s.anchor?'Point at the destination':'Point at the '+(s.mode==='paste'?'paste reference':'object or reference point');
  if(s.placement){
    const what=s.placement.names?.[s.placement.index??0]??s.placement.text??s.placement.symbol;
    return s.mode==='label'?'Point at a wire to name '+what:'Point at the placement location · '+what;
  }
  if(object(s.mode))return 'Point at an object · '+s.mode.replace('-', ' ');
  if(s.mode==='zoom')return 'Drag a zoom box or point at '+(s.anchor?'the opposite corner':'the first corner');
  if(shape(s.mode))return s.anchor?'Point at the second point':'Point at the first point';
  if(s.mode==='pen')return 'Drag to mark the schematic';
  return 'Select an object or start a command';
}
