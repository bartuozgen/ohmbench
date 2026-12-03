import {createElement} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {it,expect} from 'vitest';
import {App} from './App';
import {opFields} from './components';
it('renders the workspace shell before API results arrive',()=>{
  const html=renderToStaticMarkup(createElement(App));
  for(const id of ['workbench','schematic-canvas','waveform-canvas','chat-input','simulate','test-environment-tab','skin-a','skin-b'])expect(html).toContain('data-testid="'+id+'"');
  expect(html).toContain('Workspace unavailable');expect(html).toContain('No measures');expect(html).not.toMatch(/https?:\/\//);
});
it('derives transistor metrics from measured quantities and represents unavailable values',()=>{
  const fields=Object.fromEntries(opFields({vgs:.9,vth:.6,gm:.002,id:.0002,gds:.000005}).map(f=>[f.key,f.text]));
  expect(fields.Vov).toBe('0.3 V');expect(fields['gm/Id']).toBe('10 1/V');expect(fields.ro).toBe('200000 Ω');expect(fields.Vds).toBe('—');
  expect(opFields()).toHaveLength(11);
});
