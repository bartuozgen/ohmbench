import {it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {Files} from './files.ts';
import {Simulation} from './jobs.ts';
import type {WsEvent} from './protocol.ts';
const available=!spawnSync('ngspice',['--version']).error;
const circuit='MOS test\nVdd d 0 1.8\nVgg g 0 1\nxlonghierarchicalinstancename d g 0 cell\n.subckt cell d g s\nm1 d g s s n l=1u w=10u\n.ends\n.model n nmos level=1 vto=.4\n';
it.skipIf(!available)('runs ngspice, retains two control raws, measures and hierarchical device OP',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-sim-'));
  try {
    const events:WsEvent[]=[];const r=new Simulation(new Files(dir),e=>events.push(e));
    await r.start(circuit+'.control\ntran 1n 2n\nmeas tran peak MAX v(d)\nwrite first.raw all\nwrite second.raw v(g)\nquit\n.endc\n.end\n','ngspice',[]);
    expect(events.at(-1)).toMatchObject({exitCode:0,measures:{peak:1.8}});
    expect(r.raws.sort()).toEqual(['first.raw','second.raw']);
    expect(r.raw('second.raw').length).toBeGreaterThan(64);
    expect(r.op.devices['m.xlonghierarchicalinstancename.m1']).toMatchObject({vgs:1,vds:1.8,vth:.4});
    expect(r.op.devices['m.xlonghierarchicalinstancename.m1']?.gm).toBeGreaterThan(0);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
it.skipIf(!available)('collects a batch raw and detects control errors despite quit returning zero',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-sim-'));
  try {
    const events:WsEvent[]=[];const r=new Simulation(new Files(dir),e=>events.push(e));
    await r.start(circuit+'.op\n.end\n','ngspice',[]);expect(r.raws).toContain('result.raw');
    const bad=new Simulation(new Files(dir),e=>events.push(e));
    await bad.start(circuit+'.control\nprint v(missing)\nquit\n.endc\n.end\n','ngspice',[]);
    expect(events.at(-1)).toMatchObject({type:'sim.done',exitCode:1});
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
it('cancels a simulator process group and reports cancellation',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-stop-'));
  try {
    const events:WsEvent[]=[];
    const r=new Simulation(new Files(dir),e=>{
      events.push(e);
      if(e.type==='sim.log' && e.line==='ready') r.job.stop();
    });
    const waitForSignal="const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','setInterval(()=>{},60000)'],{stdio:'inherit'});child.on('spawn',()=>console.log('ready'));";
    await r.start('Cancellable job\n.end\n','ngspice',[],process.execPath,['-e',waitForSignal]);
    expect(events.at(-1)).toMatchObject({type:'sim.done',error:'Cancelled',exitCode:1});
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
it.skipIf(!available)('collects an explicitly named binary RAW without a raw extension',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-custom-raw-'));
  try {
    const run=new Simulation(new Files(dir),()=>{});
    await run.start(circuit+'.control\nop\nwrite bias.dat\nquit\n.endc\n.end\n','ngspice',[]);
    expect(run.raws).toEqual(['bias.dat']);
    expect(run.raw().subarray(0,6).toString()).toBe('Title:');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
it.skipIf(!available)('writes the last DC sweep of a control-only deck with no write or quit',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-dc-'));
  try{
    const run=new Simulation(new Files(dir),()=>{});
    await run.start('Sweep\nV1 a 0 1\nR1 a 0 1k\n.control\ndc V1 0 1 .1\nreset\ndc V1 0 2 .1\n.endc\n.end\n','ngspice',[]);
    expect(run.error).toBeUndefined();
    expect(run.raw().subarray(0,512).toString('latin1')).toMatch(/No\. Points:\s*21/);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

it('keeps completed RAW data when ngspice reports control or expression warnings',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-sim-warning-'));
  try {
    const events:WsEvent[]=[];
    const run=new Simulation(new Files(dir),event=>events.push(event));
    const checkvalid='Warning from checkvalid: vector run is not available or has zero length.';
    const sqrt='Error: argument out of range for sqrt';
    run.job.run=async (_command,args,cwd,line)=>{
      if(args.includes('input.cir')){
        line(checkvalid);
        line(sqrt);
        fs.writeFileSync(path.join(cwd,'result.raw'),'Title: transient\nNo. Points: 1\n');
      }
      return 0;
    };
    await run.start(circuit+'.op\n.end\n','ngspice',[]);
    expect(events).toContainEqual({type:'sim.log',runId:run.id,line:checkvalid});
    expect(events).toContainEqual({type:'sim.log',runId:run.id,line:'Warning: '+sqrt});
    expect(events.at(-1)).toMatchObject({type:'sim.done',exitCode:0,raws:['result.raw']});
    expect(run.raw().toString()).toContain('No. Points: 1');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

it.each([
  [0,'Error: incomplete or empty netlist',true],
  [0,'ERROR: fatal error in ngspice, exit(1)',true],
  [1,'Error: Could not find include file nested.inc',false],
  [0,'Warning from checkvalid: vector missing is not available',false],
] as const)('reports the decisive simulator line for exit %i with %s',async(exit,line,hasRaw)=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-sim-error-'));
  try {
    const events:WsEvent[]=[];
    const run=new Simulation(new Files(dir),event=>events.push(event));
    run.job.run=async (_command,_args,cwd,output)=>{
      if(hasRaw)fs.writeFileSync(path.join(cwd,'result.raw'),'Title: partial output\n');
      if(exit!==0 || hasRaw)output('Warning: optional vector is missing');
      output(line);
      return exit;
    };
    await run.start(circuit+'.op\n.end\n','ngspice',[]);
    expect(events.at(-1)).toMatchObject({type:'sim.done',exitCode:1,error:line});
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

it('leaves unresolved includes to ngspice and names a missing one',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-save-include-'));
  try {
    const events:WsEvent[]=[];
    const run=new Simulation(new Files(dir),event=>events.push(event));
    let input='';
    run.job.run=async (_command,_args,cwd,line)=>{
      input=fs.readFileSync(path.join(cwd,'input.cir'),'utf8');
      line('Error: Could not find include file missing probes.save');
      return 1;
    };
    await run.start('Test\n.lib cornerMOSlv.lib mos_tt\n.include "missing probes.save"\n.end\n','ngspice',[],undefined,undefined,path.join(dir,'test.sch'));
    expect(input).toContain('.lib cornerMOSlv.lib mos_tt');
    expect(events.at(-1)).toMatchObject({type:'sim.done',exitCode:1,error:'Error: Could not find include file missing probes.save'});
    expect(fs.existsSync(path.join(dir,'missing probes.save'))).toBe(false);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
