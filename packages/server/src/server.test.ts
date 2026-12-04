import {it,expect} from 'vitest';
import {once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {WebSocket} from 'ws';
import {serve} from './server.ts';
import {Tools,TrustRequired} from './tools.ts';
import {Files} from './files.ts';
it('protects HTTP and WebSocket, saves with conflict detection and watches replacements',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-http-'));
  const app=await serve({root,assets:root,port:0});
  const u=new URL(app.url),token=u.searchParams.get('token')!;
  const req=(url:string,headers:Record<string,string>,method='GET',body?:unknown)=>new Promise<{code:number,data:string}>(resolve=>{
    const r=http.request(u.origin+url,{method,headers},res=>{
      let data='';res.on('data',s=>data+=s);res.on('end',()=>resolve({code:res.statusCode!,data}));
    });r.end(body && JSON.stringify(body));
  });
  try {
    const headers={'x-ohmbench-token':token};
    for(const [h,status] of [[{},401],[{...headers,host:'example.test'},403],[{...headers,origin:'null'},403],[headers,200]] as const)
      expect((await req('/api/workspace',h)).code).toBe(status);
    const wsUrl=u.origin.replace('http','ws')+'/ws?token='+token;
    const invalid=new WebSocket(wsUrl,{origin:'https://example.test'});
    expect((await once(invalid,'error'))[0].message).toContain('403');
    const client=new WebSocket(wsUrl,{origin:u.origin});
    await once(client,'open');
    expect((await req('/api/file',headers,'PUT',{path:'new.sch',text:'v {}\n',baseMtime:null})).code).toBe(200);
    expect((await req('/api/file',headers,'PUT',{path:'new.sch',text:'v {}\n',baseMtime:null})).code).toBe(409);
    const notice=once(client,'message');fs.appendFileSync(path.join(root,'new.sch'),'G {}\n');
    const [raw]=await notice;expect(JSON.parse(raw.toString()).type).toBe('file.changed');
    client.terminate();
  } finally {app.close();fs.rmSync(root,{recursive:true,force:true});}
});
it('requires confirmation again when argument templates change',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-tools-'));
  try {
    const files=new Files(dir);files.directory('.ohmbench');
    const tools=new Tools(files,()=>{},path.join(dir,'trust'));
    const change=(s:string)=>files.save('.ohmbench/tools.json',JSON.stringify({editor:{open:{command:'cat',args:[s]}}}),undefined);
    change('{path}');
    const review=()=>{try{tools.template('editor','open');}catch(e){return e as TrustRequired;}throw Error();};
    const first=review();expect(first.commands.editor?.open?.command).toBe('cat');
    expect(tools.template('editor','open',first.hash).custom).toBe(true);
    expect(tools.template('editor','open').custom).toBe(true);
    change('changed');expect(review().hash).not.toBe(first.hash);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
it('lists installed kits and switches symbol search roots without granting workspace writes to the kit', async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-kits-'));
  const previous=process.env.PDK_ROOT, pdks=path.join(root,'kits'),work=path.join(root,'design');
  fs.mkdirSync(work);
  for(const kit of ['first','second']){
    const lib=path.join(pdks,kit,'libs.tech/xschem');
    fs.mkdirSync(lib,{recursive:true});fs.writeFileSync(path.join(lib,'cell.sym'),kit);
  }
  process.env.PDK_ROOT=pdks;
  try{
    const app=await serve({root:work,assets:work,port:0,pdk:'first'});
    try {
      const url=new URL(app.url),headers={'x-ohmbench-token':url.searchParams.get('token')!};
      const req=(route:string,body?:object)=>fetch(url.origin+'/api/'+route,{method:body?'POST':'GET',headers,body:JSON.stringify(body)});
      expect(await (await req('workspace')).json()).toMatchObject({pdks:['first','second'],pdk:'first'});
      expect((await req('workspace/pdk',{pdk:'../other'})).status).toBe(400);
      expect((await req('workspace/pdk',{pdk:'second'})).status).toBe(200);
      expect(await (await req('symbol?ref=cell')).json()).toMatchObject({text:'second'});
    } finally {app.close();}
  } finally {
    if(previous===undefined)delete process.env.PDK_ROOT;else process.env.PDK_ROOT=previous;
    fs.rmSync(root,{recursive:true,force:true});
  }
});
