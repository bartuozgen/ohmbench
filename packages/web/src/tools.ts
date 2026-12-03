import type { Point } from './geometry';
export type Mode = 'select'|'wire'|'place'|'move'|'pen'|'line'|'box'|'arc'|'pin'|'text';
export type ToolState = {mode: Mode; anchor?: Point; cursor?: Point};
export type Action = {type:'choose'; mode:Mode} | {type:'escape'} | {type:'point'|'hover'; point:Point; terminal?:boolean};
export function toolReducer(s:ToolState,a:Action):ToolState {
  if(a.type==='escape') return {mode:'select'};
  if(a.type==='choose') return {mode:a.mode};
  if(a.type==='hover') return {...s,cursor:a.point};
  if(s.mode==='wire') return a.terminal && s.anchor ? {mode:'select'} : {...s,anchor:a.point,cursor:a.point};
  if(['box','line','arc','move'].includes(s.mode)) return s.anchor ? {mode:'select'} : {...s,anchor:a.point,cursor:a.point};
  return s;
}
