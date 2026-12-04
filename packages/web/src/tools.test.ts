import {expect,it} from 'vitest';
import {initialTool,transition,turn,wirePreview,type Action,type Target,type ToolState} from './tools';
import {shortcut} from './commands';
const at=(x:number,y:number,hits:string[]=[],terminal=false):Target=>{
  const point={x,y};
  return {raw:point,screen:point,point,hits,terminal};
};
function click(s:ToolState,pt:Target,selection:string[]=[],button=0){
  return transition(transition(s,{type:'down',at:pt,button},selection)[0],{type:'up',at:pt,button},selection);
}
const escape=(s:ToolState,selection:string[]=[])=>transition(s,{type:'escape'},selection);
it('starts on a terminal, previews an elbow, and stays armed after finishing a wire',()=>{
  let s=click({mode:'wire'},at(0,0,[],true))[0];
  expect(wirePreview(s,at(20,10))).toEqual([{x:0,y:0},{x:20,y:0},{x:20,y:10}]);
  s=click(s,at(20,10),[],2)[0];
  const [next,effects]=click(s,at(20,10,[],true));
  expect(effects).toEqual([{type:'wire',wide:false,points:[{x:0,y:0},{x:0,y:10},{x:20,y:10}]}]);
  expect(next.mode).toBe('wire');
  expect(next.vertices).toBeUndefined();
});
it('backs up one clicked leg at a time, then disarms, then deselects',()=>{
  let s=click({mode:'bus'},at(0,0))[0];
  s=click(s,at(20,10))[0];s=click(s,at(30,20))[0];
  s=escape(s)[0];expect(s.vertices).toHaveLength(3);
  s=escape(s)[0];expect(s.vertices).toEqual([{x:0,y:0}]);
  s=escape(s)[0];expect(s.vertices).toBeUndefined();
  s=escape(s)[0];expect(s.mode).toBe('select');
  expect(escape(s,['r1'])[1]).toEqual([{type:'select',ids:[]}]);
});
it('uses a double click to complete a nonterminal wide wire as one edit',()=>{
  const start=click({mode:'bus'},at(0,0))[0],end=at(40,0);
  const point=click(start,end)[0];
  const [s,effects]=transition(point,{type:'double',at:end},[]);
  expect(effects).toEqual([{type:'wire',wide:true,points:[{x:0,y:0},{x:40,y:0}]}]);
  expect(s.mode).toBe('bus');
});
it.each(['stretch','move','copy'] as const)('accepts either selection order and repeats %s',mode=>{
  const a=at(20,10,['r1']),b=at(70,40);
  const [post,select]=click({mode},a);
  const [pre]=click({mode},a,['r1']);
  expect(select).toEqual([{type:'select',ids:['r1']}]);
  for(const s of [post,pre]){
    const [next,effects]=click(s,b,['r1']);
    expect(effects).toEqual([{type:'objects',mode,ids:['r1'],delta:{x:50,y:30}}]);
    expect(next.mode).toBe(mode);expect(next.anchor).toBeUndefined();
    expect(escape(s,['r1'])[0].mode).toBe(mode);
  }
});
it('applies object commands to a selection or waits for a target',()=>{
  const a=at(5,5,['R1']);
  const choose={type:'choose',mode:'rotate'} as const;
  expect(transition(initialTool,choose,['R1'])[1]).toEqual([{type:'objects',mode:'rotate',ids:['R1']}]);
  const [armed]=transition(initialTool,choose,[]);
  expect(click(armed,a)[1]).toContainEqual({type:'objects',mode:'rotate',ids:['R1']});
});
it('cycles overlap, adds with Shift, and removes with the control modifier',()=>{
  const target=at(5,5,['r1','r2']);
  const [s,first]=click(initialTool,target);
  expect(first).toEqual([{type:'select',ids:['r1']}]);
  expect(click(s,target,['r1'])[1]).toEqual([{type:'select',ids:['r2']}]);
  const modified=(modifier:'add'|'remove',selection:string[])=>{
    const [down]=transition(s,{type:'down',at:target,modifier},selection);
    return transition(down,{type:'up',at:target},selection)[1];
  };
  expect(modified('add',['r2'])).toEqual([{type:'select',ids:['r2','r1']}]);
  expect(modified('remove',['r2','r1'])).toEqual([{type:'select',ids:['r2']}]);
});
it('captures drag intent and emits one edit on release',()=>{
  const a=at(10,10,['r1']),b=at(40,25);
  const [down]=transition(initialTool,{type:'down',at:a},[]);
  const [drag,effects]=transition(down,{type:'hover',at:b},[]);
  expect(effects).toEqual([]);
  expect(transition(drag,{type:'up',at:b},[])[1]).toContainEqual({type:'objects',mode:'stretch',ids:['r1'],delta:{x:30,y:15}});
  expect(transition(drag,{type:'cancel'},[])[0].gesture).toBeUndefined();
});
it.each(['place','label','pin','text'] as const)('repeats %s and remembers placement settings',mode=>{
  const command:Action={type:'choose',mode,placement:{symbol:'res.sym',props:{value:'2k'},names:['in','out'],rot:0,flip:0,rows:2,columns:1}};
  const target:Target={...at(0,0),snapped:'wire'};
  const [armed]=transition(initialTool,command,[]);
  const [next,effects]=click(armed,target);
  expect(effects[0]).toMatchObject({type:'place',mode,placement:{props:{value:'2k'}}});
  expect(next.placement?.index).toBe(1);
  expect(next.mode).toBe(mode);
  expect(transition(escape(next)[0],{type:'repeat'},[])[0].placement).toEqual(command.placement);
});
it('rotates and reflects on screen axes',()=>{
  const initial={rot:1,flip:0} as const;
  expect(turn(initial,'rotate')).toEqual({rot:2,flip:0});
  expect(turn(initial,'flip-x')).toEqual({rot:3,flip:1});
  expect(turn(initial,'flip-y')).toEqual({rot:1,flip:1});
});
it.each([
  ['i','Create Instance'],['w','Wire'],['W','Wide wire',{shiftKey:true}],['l','Wire Name'],['p','Pin'],['n','Text'],['c','Copy'],
  ['m','Stretch'],['M','Move',{shiftKey:true}],['r','Rotate'],['R','Flip sideways',{shiftKey:true}],['r','Flip upside down',{ctrlKey:true}],
  ['q','Properties'],['Delete','Delete'],['Backspace','Delete'],['u','Undo'],['U','Redo',{shiftKey:true}],
  ['z','Zoom in x2',{ctrlKey:true}],['z','Undo',{metaKey:true}],['Z','Redo',{metaKey:true,shiftKey:true}],
  ['z','Zoom to box'],['Z','Zoom out x2',{shiftKey:true}],['[','Zoom out x2'],[']','Zoom in x2'],['ArrowLeft','Pan left'],
  ['f','Fit schematic'],['e','Descend'],['e','Return to parent',{ctrlKey:true}],['x','Check'],['X','Check and save',{shiftKey:true}],
  ['s','Save',{ctrlKey:true}],['s','Save',{metaKey:true}],['a','Select all',{metaKey:true}],['d','Deselect all',{ctrlKey:true}],
  ['9','Highlight net'],['0','Clear highlights'],['F3','Command Options'],[' ','Repeat'],['Enter','Repeat'],
  ['k','Command palette',{ctrlKey:true}],['?','Shortcuts',{shiftKey:true}],['w',undefined,{altKey:true}],['i',undefined,{isComposing:true}],
] as const)('maps key %s to %s',(key,command,mods)=>{
  expect(shortcut({key,altKey:false,ctrlKey:false,metaKey:false,shiftKey:false,isComposing:false,...mods})).toBe(command);
});

it('zooms on right drag without dropping a wire and changes elbow on right click',()=>{
  const a=at(0,0),b=at(40,20);
  const [armed]=click({mode:'wire'},a);
  const [down]=transition(armed,{type:'down',at:a,button:2},[]);
  const [drag]=transition(down,{type:'hover',at:b},[]);
  const [next,effects]=transition(drag,{type:'up',at:b,button:2},[]);
  expect(effects).toEqual([{type:'rectangle',mode:'zoom',a:a.raw,b:b.raw,modifier:'replace'}]);
  expect(next.vertices).toEqual([a.point]);expect(next.mode).toBe('wire');
  expect(click(next,b,[],2)[0].vertical).toBe(true);
});
it.each(['line','box','arc'] as const)('draws and repeats %s',mode=>{
  const a=at(0,0),b=at(20,30);
  const [armed]=click({mode},a);
  const [next,effects]=click(armed,b);
  expect(effects).toEqual([{type:'draw',mode,a:a.point,b:b.point}]);
  expect(next.mode).toBe(mode);
  expect(next.anchor).toBeUndefined();
});
it('hands Space-drag to pan instead of selecting and only emits screen deltas',()=>{
  const a=at(0,0,['r1']),b=at(30,30);
  const [down]=transition(initialTool,{type:'down',at:a,pan:true},[]);
  const [move,effects]=transition(down,{type:'hover',at:b},[]);
  expect(effects).toEqual([{type:'pan',delta:{x:30,y:30}}]);
  expect(transition(move,{type:'up',at:b},[])[1]).toEqual([{type:'pan',delta:{x:0,y:0}}]);
});
