import {expect,it} from 'vitest';
import {toolReducer,type ToolState} from './tools';
const point={x:10,y:20};
it('continues a wire at a bend and terminates on a pin',()=>{
  let s:ToolState={mode:'wire'};
  s=toolReducer(s,{type:'point',point,terminal:true});expect(s.anchor).toEqual(point);
  s=toolReducer(s,{type:'point',point:{x:35,y:40}});expect(s.anchor?.x).toBe(35);
  expect(toolReducer(s,{type:'point',point,terminal:true})).toEqual({mode:'select'});
});
it.each(['move','arc','line','box'] as const)('completes %s after two points',mode=>{
  const s=toolReducer({mode},{type:'point',point});
  expect(toolReducer(s,{type:'hover',point:{x:0,y:0}}).anchor).toEqual(point);
  expect(toolReducer(s,{type:'point',point})).toEqual({mode:'select'});
});
it('drops stale anchors when switching or cancelling tools',()=>{
  const s:ToolState={mode:'wire',anchor:point,cursor:point};
  expect(toolReducer(s,{type:'choose',mode:'arc'})).toEqual({mode:'arc'});
  expect(toolReducer(s,{type:'escape'})).toEqual({mode:'select'});
});
