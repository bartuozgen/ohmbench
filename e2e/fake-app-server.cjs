#!/usr/bin/env node
const {createInterface}=require('node:readline');
const send=message=>process.stdout.write(JSON.stringify(message)+'\n');
let sequence=0;
createInterface({input:process.stdin}).on('line',line=>{
  const {id,method}=JSON.parse(line);
  if(id===undefined)return;
  const reply=result=>send({id,result});
  if(method==='account/read')return reply({account:{planType:'test'}});
  if(method==='account/login/start')return reply({userCode:'test-code'});
  if(method==='thread/start')return reply({thread:{id:'local'}});
  if(method==='turn/start'){
    const turnId=String(++sequence),threadId='local';
    reply({turn:{id:turnId}});
    const delta='!set R1 value=22k\nR1 is 22k now.';
    send({method:'item/agentMessage/delta',params:{turnId,threadId,delta}});
    return send({method:'turn/completed',params:{threadId,turnId,turn:{id:turnId,status:'completed'}}});
  }
  reply({});
});
