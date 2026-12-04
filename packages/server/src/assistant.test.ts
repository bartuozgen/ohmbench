import {readFileSync} from 'node:fs';
import {it,expect} from 'vitest';
import {EditScript,parse,parseSymbol,type SymbolResolver} from '@ohmbench/core';
import {Assistant} from './assistant.ts';
import {AnswerStream,circuitText} from './circuit.ts';
import type {WsEvent} from './protocol.ts';

const resolve:SymbolResolver=ref=>{try {return parseSymbol(ref,ref,readFileSync('symbols/'+ref,'utf8'));} catch {return null;}};
const ota=()=>parse(readFileSync('examples/two_stage_ota.sch','utf8'));
const request=(text:string)=>({file:'a.sch',text,context:'circuit',script:new EditScript(ota(),resolve,'a.sch')});

it('runs commands as they stream in and asks once for corrections',async()=>{
  const script=`
    const readline=require('node:readline'),fs=require('node:fs');
    let init=false,threads=0,turns=0,reads=0;
    const emit=m=>process.stdout.write(JSON.stringify(m)+'\\n');
    readline.createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params:p}=JSON.parse(line);
      const reply=result=>emit({id,result});
      if(method==='initialize'){init=true;return reply({})}
      if(!init)process.exit(2);
      if(method==='account/read'){if(++reads>1)process.exit(5);return reply({account:{email:'a@example.test',planType:'plus'}})}
      if(method==='account/rateLimits/read')return reply({rateLimits:{primary:{usedPercent:10,resetsAt:42}}});
      if(method==='thread/start'){
        if(p.sandbox!=='read-only' || p.approvalPolicy!=='never' || fs.readdirSync(p.cwd).length)process.exit(3);
        return reply({thread:{id:'thread'+(++threads)}});
      }
      if(method==='turn/start'){
        if(p.sandboxPolicy.networkAccess || p.effort!=='low' || p.input[0].type!=='text')process.exit(4);
        const turnId='turn'+(++turns),text=p.input[0].text;
        reply({turn:{id:turnId}});
        const notice=(method,params)=>emit({method,params:{threadId:p.threadId,turnId,...params}});
        const say=delta=>notice('item/agentMessage/delta',{delta});
        if(text.includes('failed and changed nothing')) say('!set RD2 value=3k');
        else if(text.includes('Request: again')) say(text.includes('User: first')?'I remember':'I forgot');
        else {say('!set RD1 va');say('lue=2k\\n!set RX value=3k\\nDo');say('ne!');}
        notice('turn/completed',{turn:{id:turnId,status:'completed'}});
      }
    });`;
  const events:WsEvent[]=[];let done=()=>{};
  const a=new Assistant(e=>{events.push(e);if(e.type==='assistant.done')done();},process.execPath,['-e',script]);
  const ask=async(text:string)=>{
    events.length=0;
    const complete=new Promise<void>(r=>{done=r;});
    const {turnId}=await a.message(request(text));await complete;
    expect(events.every(e=>!('turnId' in e) || e.turnId===turnId)).toBe(true);
    return events.at(-1);
  };
  try {
    expect(await a.account()).toMatchObject({signedIn:true,usedPercent:10});
    const set=(instance:string,value:string)=>({op:'set_prop',instance,key:'value',value});
    expect(await ask('first')).toMatchObject({type:'assistant.done',ops:[set('RD1','2k'),set('RD2','3k')]});
    expect(events[0]).toMatchObject({type:'assistant.edit',command:'!set RD1 value=2k',ops:[set('RD1','2k')]});
    expect(events[1]).toMatchObject({command:'!set RX value=3k',error:'No device named RX'});
    expect(events.flatMap(e=>e.type==='assistant.delta'?[e.text]:[]).join('')).toBe('Done!\n');
    await ask('again');
    expect(events.flatMap(e=>e.type==='assistant.delta'?[e.text]:[]).join('')).toBe('I remember\n');
  } finally {a.close();}
});
it('separates prose from commands',()=>{
  const out:string[]=[],commands:string[]=[];
  const s=new AnswerStream(t=>out.push(t),c=>commands.push(c));
  for(const c of 'Hi!\n```\n!sim\n  !del R1\n```\n\nuse `x`\n`y` ok\n!text 0,0 "a"') s.push(c);
  s.finish();
  expect(commands).toEqual(['!sim','!del R1','!text 0,0 "a"']);
  expect(out.join('')).toBe('Hi!\n\nuse `x`\n`y` ok\n');
});
it('describes the circuit, the selection and a failed run',()=>{
  const doc=ota(),rd1=doc.records.find(r=>r.kind==='instance' && r.props.includes('name=RD1'))!;
  const text=circuitText('a.sch',doc,resolve,[rd1.id],['devices/res.sym'],{log:['no convergence'],failed:true,op:{nodes:{out:0.90001},devices:{m1:{gm:1e-3,junk:1}}}});
  expect(text).toContain('Selected by the user: RD1');
  expect(text).toContain('npn(C,B,E)');
  expect(text).toContain('out=0.9\nm1: gm=0.001');
  expect(text).toContain('no convergence');
  expect(text).not.toContain('junk');
});
it('reports missing CLI, signed-out and exhausted accounts',async()=>{
  const missing=new Assistant(()=>{},'/nonexistent/ohmbench-codex');
  expect(await missing.account()).toMatchObject({available:false,error:'Codex CLI is missing'});
  for(const signedIn of [false,true]) {
    const code=`require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const m=JSON.parse(line);if(!m.id)return;
      const result=m.method==='account/read'?{account:${signedIn?'{}':'null'}}:m.method==='account/rateLimits/read'?{ordinaryUsageAllowed:false}:{};
      console.log(JSON.stringify({id:m.id,result}));
    })`;
    const assistant=new Assistant(()=>{},process.execPath,['-e',code]);
    try {
      const error=signedIn?'Codex usage limit reached':'Sign in to Codex';
      expect(await assistant.account()).toMatchObject({signedIn,error});
      await expect(assistant.message(request('x'))).rejects.toThrow(error);
    } finally {assistant.close();}
  }
});
