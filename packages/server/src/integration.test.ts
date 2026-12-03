import {it,expect} from 'vitest';
import {once} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {spawnSync} from 'node:child_process';
import {WebSocket} from 'ws';
import {parseRaw} from '@ohmbench/core';
import {serve} from './server.ts';
import {words} from './commands.ts';
it.skipIf(spawnSync('ngspice',['--version']).error!==undefined)('netlists and simulates the bundled RC example through the HTTP API',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-rc-'));
  const example='rc_lowpass.sch';
  fs.copyFileSync(path.resolve('examples',example),path.join(root,example));
  const app=await serve({root,assets:path.resolve('.'),initialFile:example,port:0,commandPort:0});
  const u=new URL(app.url),token=u.searchParams.get('token')!;
  try {
    const socket=net.connect(app.commandPort!,'127.0.0.1');
    await once(socket,'connect');socket.write('xschem netlist\n');
    const [line]=await once(socket,'data');socket.end();
    expect(fs.readFileSync(line.toString().trim(),'utf8')).toMatch(/\.control/i);
    const ws=new WebSocket(u.origin.replace('http','ws')+'/ws?token='+token);
    await once(ws,'open');
    const headers={'x-ohmbench-token':token,'content-type':'application/json'};
    const logs:string[]=[];
    const done=new Promise<Record<string,any>>(resolve=>ws.on('message',buf=>{
      const msg=JSON.parse(buf.toString());if(msg.type==='sim.log') logs.push(msg.line);if(msg.type==='sim.done')resolve(msg);
    }));
    const response=await fetch(u.origin+'/api/simulate',{method:'POST',headers,body:JSON.stringify({path:example})});
    const result=await response.json();expect(result).toHaveProperty('runId');
    const completed=await done;expect(completed,logs.join('\n')).toMatchObject({exitCode:0,runId:result.runId});
    const raw=await fetch(u.origin+'/api/simulate/'+result.runId+'/raw',{headers});
    expect(raw.status).toBe(200);const waves=parseRaw(await raw.arrayBuffer());expect(waves[0]?.points).toBeGreaterThan(100);
    const client=net.connect(app.commandPort!,'127.0.0.1');await once(client,'connect');
    ws.on('message',buf=>{const e=JSON.parse(buf.toString());if(e.type==='remote.command')ws.send(JSON.stringify({type:'remote.result',id:e.id,result:e.command.join('|')}));});
    client.write('xschem setprop instance R1 value {10 k}\n');expect((await once(client,'data'))[0].toString()).toBe('setprop|instance|R1|value|10 k\n');
    client.end();ws.terminate();
  } finally {app.close();fs.rmSync(root,{recursive:true,force:true});}
});
it('parses command words without evaluating Tcl',()=>{
  expect(words('xschem setprop instance {a b} key {[expr {2+2}]}')).toEqual(['xschem','setprop','instance','a b','key','[expr {2+2}]']);
  expect(()=>words('xschem load {bad')).toThrow();
});
