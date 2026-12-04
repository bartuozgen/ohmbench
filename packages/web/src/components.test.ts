import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {it,expect} from 'vitest';
import {App} from './App';
import {opFields} from './components';
import {OptionsForm} from './EditorForms';
import {Waveform} from './Waveform';
it('renders the workspace shell before API results arrive',()=>{
  const html=renderToStaticMarkup(createElement(App));
  for(const id of ['workbench','schematic-canvas','waveform-canvas','chat-input','simulate','test-environment-tab'])expect(html).toContain('data-testid="'+id+'"');
  expect(html).toContain('data-skin="b"');expect(html).not.toContain('data-testid="skin-a"');
  expect(html).toContain('Workspace unavailable');expect(html).toContain('No measures');expect(html).not.toMatch(/https?:\/\//);
  expect(html).toContain('Loading account…');expect(html).not.toContain('Account unavailable');
});
it('keeps appearance choices in editor options',()=>{
  const value={grid:10,snap:10,gravity:8,wheel:'auto',symbol:'#00ff00',wire:'#00aaff',pin:'#ff0000',label:'#ffff00',text:'#fffddd'};
  const html=renderToStaticMarkup(createElement(OptionsForm,{value,skin:'b',apply:()=>{},setSkin:()=>{}}));
  expect(html).toContain('data-testid="skin-a"');expect(html).toContain('data-testid="skin-b"');
});
it('renders the trace name in a separate legend above the waveform axis',()=>{
  const data={title:'Example',plot:'AC',complex:true,points:1,
    variables:[{name:'frequency',unit:'frequency'},{name:'v(out)',unit:'voltage'}],
    real:[Float64Array.of(10),Float64Array.of(1)]};
  const html=renderToStaticMarkup(createElement(Waveform,{data,names:['v(out)'],setNames:()=>{},skin:'a'}));
  expect(html).toMatch(/aria-label="Trace legend".*title="Remove v\(out\)".*<canvas/);
});
it('derives transistor metrics from measured quantities and represents unavailable values',()=>{
  const fields=Object.fromEntries(opFields({vgs:.9,vth:.6,gm:.002,id:.0002,gds:.000005}).map(f=>[f.key,f.text]));
  expect(fields.Vov).toBe('300 mV');expect(fields['gm/Id']).toBe('10 1/V');expect(fields.ro).toBe('200 kΩ');expect(fields.Vds).toBe('—');
  expect(opFields()).toHaveLength(11);
});
it('labels an inferred MOS region separately from a reported model region',()=>{
  const point={vgs:.9,vth:.6,vds:1,vdsat:.3};
  expect(opFields(point,'nmos4.sym').at(-1)?.text).toBe('saturation (est.)');
  expect(opFields({...point,vds:.1},'nmos4.sym').at(-1)?.text).toBe('linear (est.)');
  expect(opFields(point,'res.sym').at(-1)?.text).toBe('—');
});
it('renders measured currents, conductance and resistance with SI prefixes',()=>{
  const fields=Object.fromEntries(opFields({id:.0000955598,gm:.000637066,gds:.0000018}).map(f=>[f.key,f.text]));
  expect(fields).toMatchObject({Id:'95.6 µA',gm:'637 µS',gds:'1.8 µS',ro:'555.6 kΩ'});
});
it('masks the account identifier in the rendered assistant',async()=>{
  const {Assistant}=await import('./Assistant');
  const noop=()=>{};
  const email=['sample','example.test'].join('@');
  const html=renderToStaticMarkup(createElement(Assistant,{account:{available:true,signedIn:true,email,plan:null,usedPercent:null,resetsAt:null,error:null},messages:[],pending:false,connected:true,path:'rc.sch',mentions:[],selected:[],marks:0,clearMarks:noop,send:noop,stop:noop,login:noop,refresh:noop,changes:0,accept:noop,discard:noop,stale:false,careful:false,setCareful:noop,review:false,setReview:noop}));
  expect(html).toContain('s•••@example.test');
  expect(html).not.toContain(email);
});
