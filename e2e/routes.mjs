import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {workspace} from './workspace.mjs';

test('packaged server serves assets, saves, detects conflicts and runs ngspice', {timeout:30000},async t=>{
  const {url,api}=await workspace(t);
  assert.equal((await fetch(url)).status,200);
  assert.equal((await api('workspace')).status,200);
  assert.equal((await api('workspace/pdk','POST',{pdk:'test-kit'})).status,200);
  const path='common_source.sch';
  const file=await (await api('file?path='+path)).json();
  assert.equal((await (await api('assistant/account')).json()).signedIn,true);
  assert.equal((await (await api('assistant/login','POST',{method:'device'})).json()).userCode,'test-code');
  const message=await api('assistant/message','POST',{path,text:'Change R1',schematic:file.text,selection:[]});
  assert.ok((await message.json()).turnId);
  assert.equal((await (await api('assistant/stop','POST')).json()).ok,true);
  const save={path,text:file.text,baseMtime:file.mtime};
  assert.equal((await api('file','PUT',save)).status,200);
  assert.equal((await api('file','PUT',{...save,baseMtime:0})).status,409);
  assert.equal((await api('symbol?ref=devices/res.sym')).status,200);
  assert.ok((await (await api('symbols')).json()).some(g=>g.refs.includes('devices/res.sym')));
  assert.match((await (await api('netlist','POST',{path,format:'spice'})).json()).text,/ac dec 20/i);
  assert.ok((await (await api('tools')).json()).find(tool=>tool.id==='ngspice').available);
  async function result(id,route){
    assert.ok(id);
    for(let i=0;i<200;i++){
      const response=await api('simulate/'+id+'/'+route);
      if(response.status!==409)return response;
      await response.text();
      await delay(25);
    }
    throw Error('Run did not finish');
  }
  const {jobId}=await (await api('tools/ngspice/simulate','POST',{path})).json();
  const op=await (await result(jobId,'op')).json();
  assert.ok(op.devices.m1.id>0);
  const {runId}=await (await api('simulate','POST',{path})).json();
  const raw=await result(runId,'raw');
  assert.equal(raw.status,200);
  const header=Buffer.from(await raw.arrayBuffer()).subarray(0,1200).toString('latin1');
  assert.match(header,/No. Points:\s*161/);
  const bad=await (await api('simulate','POST',{path,text:file.text.replace('ac dec 20 10 1G','.include missing.lib')})).json();
  for(const route of ['op','raw']){
    const res=await result(bad.runId,route);
    assert.equal(res.status,422);assert.match((await res.json()).error,/Simulation failed/);
  }
  const long=await (await api('simulate','POST',{path,text:file.text.replace('ac dec 20 10 1G','tran 1n 10')})).json();
  assert.equal((await api('simulate/'+long.runId+'/stop','POST')).status,200);
  assert.match((await (await result(long.runId,'raw')).json()).error,/Cancelled/);
});
