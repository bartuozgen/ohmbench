import {it,expect} from 'vitest';
import {Assistant} from './assistant.ts';
import {proposal} from './proposal.ts';
import type {WsEvent} from './protocol.ts';

it('negotiates with a local fake app-server and only streams proposal message text',async()=>{
  const script=`
    const readline=require('node:readline'),fs=require('node:fs');
    let init=false,threads=0;
    const emit=m=>process.stdout.write(JSON.stringify(m)+'\\n');
    readline.createInterface({input:process.stdin}).on('line',line=>{
      const {id,method,params:p}=JSON.parse(line);
      const reply=result=>emit({id,result});
      if(method==='initialize'){init=true;return reply({})}
      if(!init)process.exit(2);
      if(method==='account/read')return reply({account:{email:'a@example.test',planType:'plus'}});
      if(method==='account/rateLimits/read')return reply({rateLimits:{primary:{usedPercent:10,resetsAt:42}}});
      if(method==='account/login/start'){reply({verificationUrl:'https://example.test',userCode:p.type});return emit({method:'account/login/completed'})}
      if(method==='thread/start'){
        if(++threads>1 || p.sandbox!=='read-only' || p.approvalPolicy!=='never' || fs.readdirSync(p.cwd).length)process.exit(3);
        return reply({thread:{id:'thread'}});
      }
      if(method==='turn/start'){
        if(p.sandboxPolicy.networkAccess || !p.outputSchema.properties.ops || p.input[0].type!=='text')process.exit(4);
        reply({turn:{id:'one'}});
        const notice=(method,params)=>emit({method,params:{threadId:'thread',turnId:'one',...params}});
        notice('item/agentMessage/delta',{delta:'{"message":"Hel'});
        notice('item/agentMessage/delta',{delta:'lo","ops":[{"op":"delete","ids":["a"]}]}'});
        notice('turn/completed',{turn:{id:'one',status:'completed'}});
      }
    });`;
  const events:WsEvent[]=[];let done=()=>{};
  const a=new Assistant(e=>{events.push(e);if(e.type==='assistant.done')done();},process.execPath,['-e',script]);
  try {
    expect(await a.account()).toMatchObject({signedIn:true,usedPercent:10});
    expect(await a.login('device')).toMatchObject({userCode:'chatgptDeviceCode'});
    for(let i=0;i<2;i++) {
      const complete=new Promise<void>(resolve=>{done=resolve;});
      expect(await a.message('test.sch',{request:'inspect'})).toEqual({turnId:'one'});await complete;
    }
    expect(events).toContainEqual({type:'assistant.account'});
    expect(events.filter(e=>e.type==='assistant.delta').map(e=>e.text).join('')).toBe('HelloHello');
    expect(events.at(-1)).toMatchObject({message:'Hello',ops:[{op:'delete',ids:['a']}]});
  } finally {a.close();}
});
it.each([{op:'delete',ids:[1]},{op:'unknown'},{op:'move',ids:[],dx:0,dy:0,cmd:'unexpected'},{op:'add_instance',x:0,y:0,symbol:'a',rot:4,props:{}}])('rejects invalid op %j',op=>{
  expect(()=>proposal(JSON.stringify({message:'',ops:[op]}))).toThrow();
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
      await expect(assistant.message('a.sch',{})).rejects.toThrow(error);
    } finally {assistant.close();}
  }
});
