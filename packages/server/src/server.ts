import {symbolSource} from './symbol-source.ts';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomBytes,timingSafeEqual,randomUUID} from 'node:crypto';
import {WebSocketServer,WebSocket} from 'ws';
import {Files,fileRevision,HttpError,inside,walk} from './files.ts';
import {Tools,TrustRequired} from './tools.ts';
import {Assistant} from './assistant.ts';
import {Simulation} from './jobs.ts';
import {Tcl} from './tcl.ts';
import {Commands} from './commands.ts';
import {design,symbolResolver} from './design.ts';
import {circuitText} from './circuit.ts';
import {EditScript,parseSch} from '@ohmbench/core';
import type {Send} from './jobs.ts';
import type {WsEvent} from './protocol.ts';
import type {NetlistFormat} from '@ohmbench/core';

interface Options {token?:string;root:string;assets:string;pdk?:string;port:number;commandPort?:number;initialFile?:string}
function string(value:unknown,name:string):string {
  if(typeof value!=='string') throw new HttpError(400,'Expected '+name);
  return value;
}
async function body(req:http.IncomingMessage):Promise<Record<string,unknown>> {
  let size=0;const parts:Buffer[]=[];
  for await(const chunk of req) {
    size+=chunk.length;if(size>32*1024*1024) throw new HttpError(413,'Request too large');
    parts.push(chunk);
  }
  const value=JSON.parse(Buffer.concat(parts).toString() || '{}');
  if(!value || typeof value!=='object' || Array.isArray(value)) throw new HttpError(400,'Expected JSON object');
  return value;
}
export async function serve(o:Options) {
  const token=o.token ?? randomBytes(32).toString('hex');
  if(!/^[a-f0-9]{64}$/.test(token)) throw Error('Invalid session token');
  const assetToken=randomBytes(32).toString('hex');
  let cookieName='';
  const ws=new WebSocketServer({noServer:true,maxPayload:65536});
  const send=(event:WsEvent)=>{
    const msg=JSON.stringify(event);
    for(const client of ws.clients) {
      if(client.bufferedAmount>8*1024*1024) client.close(1013,'Editor is too slow to receive events');
      else if(client.readyState===WebSocket.OPEN) client.send(msg);
    }
  };
  let tcl=new Tcl(o.root,path.join(o.assets,'symbols'),o.pdk);
  const files=new Files(o.root,[...tcl.paths],process.env.PDK_ROOT);
  const webRoot=path.join(o.assets,'web');
  const tools=new Tools(files,send),assistant=new Assistant(send);
  const sim=new Map<string,Simulation>();
  const latestRun=new Map<string,Simulation>();
  const watched=new Map<string,(curr:fs.Stats,prev:fs.Stats)=>void>();
  const watch=(file:string)=>{
    if(watched.has(file)) return;
    const cb=(curr:fs.Stats,prev:fs.Stats)=>{if(curr.mtimeMs!==prev.mtimeMs || curr.ino!==prev.ino) send({type:'file.changed',path:inside(files.root,file)?path.relative(files.root,file):file,mtime:curr.mtimeMs});};
    watched.set(file,cb);fs.watchFile(file,{persistent:false,interval:350},cb);
  };
  let authority='';
  function verify(req:http.IncomingMessage,provided:unknown,expected=token) {
    if(req.headers.host!==authority || (req.headers.origin!==undefined && req.headers.origin!=='http://'+authority)) throw new HttpError(403,'Invalid request origin or host');
    if(typeof provided!=='string' || provided.length!==64 || !/^[0-9a-f]{64}$/.test(provided) || !timingSafeEqual(Buffer.from(expected),Buffer.from(provided))) throw new HttpError(401,'Invalid session token');
  }
  function simulate(name:string,text?:string,requestedSimulator?:unknown,confirmHash?:string,notify:Send=send) {
      const simulator=requestedSimulator ?? 'ngspice';
      if(simulator!=='ngspice' && simulator!=='xyce') throw new HttpError(400,'Unknown simulator');
      const {custom,template}=tools.template(simulator,'simulate',confirmHash);
      const deck=design(files,tcl,name,text,'spice',false,simulator);
      if(deck.diagnostics.some(d=>d.severity==='error')) throw new HttpError(422,deck.diagnostics.filter(d=>d.severity==='error').map(d=>d.message).join('\n'));
      const r=new Simulation(files,notify,{PDK:o.pdk});
      const args=custom?tools.expand(template,{dir:r.dir,path:path.join(r.dir,'input.cir')}):undefined;
      const init=[path.join(os.homedir(),'.spiceinit')];
      if(o.pdk && process.env.PDK_ROOT) {
        const pdkDir=path.join(process.env.PDK_ROOT,o.pdk,'libs.tech/ngspice');
        const first=['spiceinit','.spiceinit'].map(n=>path.join(pdkDir,n)).find(p=>fs.existsSync(p));
        if(first) init.unshift(files.readPath(first));
      }
      sim.set(r.id,r);
      latestRun.set(path.resolve(files.root,name),r);
      void r.start(deck.text,simulator,init,template.command,args,path.resolve(files.root,name));
      return {runId:r.id};
  }
  let current=o.initialFile;
  let library:string[]|undefined;
  const commands=new Commands(files,event=>{
    // A mutating command must reach just one editor.
    const client=[...ws.clients].find(c=>c.readyState===WebSocket.OPEN);
    client?.send(JSON.stringify(event));
  },()=>[...ws.clients].some(c=>c.readyState===WebSocket.OPEN),args=>{
    if(args[0]==='load') {current=args[1];return current!;}
    if(!current) throw Error('No current schematic');
    if(args[0]==='get') return current;
    if(args[0]==='netlist') return design(files,tcl,current,undefined,'spice').file;
    if(args[0]==='simulate') return simulate(current).runId;
    throw Error('No editor connected');
  });
  ws.on('connection',client=>client.on('message',data=>{
    try {const msg=JSON.parse(data.toString());
      if(msg.type==='remote.result' && typeof msg.id==='string') commands.reply(msg.id,String(msg.error?'error '+msg.error:msg.result ?? ''));
    } catch {client.close(1007);}
  }).on('error',()=>client.terminate()));
  function run(id:unknown) {const r=sim.get(String(id));if(!r) throw new HttpError(404,'Unknown run');return r;}
  function pdks() {
    const root=process.env.PDK_ROOT;
    if(!root || !fs.existsSync(root)) return [];
    return fs.readdirSync(root).filter(name=>/^[\w-]+$/.test(name) && fs.statSync(path.join(root,name,'libs.tech/xschem'),{throwIfNoEntry:false})?.isDirectory()).sort();
  }
  async function route(req:http.IncomingMessage,u:URL) {
    const key=req.method+' '+u.pathname,q=u.searchParams;
    if(key==='GET /api/workspace') return {root:files.root,files:[...walk(files.root)].sort((a,b)=>Number(b===o.initialFile)-Number(a===o.initialFile)).map(p=>({path:p,kind:/\.sch$/i.test(p)?'sch':/\.sym$/i.test(p)?'sym':'other',mtime:fs.statSync(files.readPath(p)).mtimeMs})),libraryPaths:files.libraries,pdks:pdks(),pdk:o.pdk ?? null,initialFile:o.initialFile};
    if(key==='GET /api/file') {const f=files.read(string(q.get('path'),'path'));watch(f.path);if(f.path.endsWith('.sch')) current=f.path;return {...f,revision:fileRevision(f.text)};}
    if(key==='GET /api/symbol') {
      const ref=string(q.get('ref'),'ref'), from=q.get('from') ?? '';
      const source=symbolSource(files,ref,from);
      if(!source)throw new HttpError(404,'Symbol missing');
      return {path:source.path,text:source.text};
    }
    if(key==='GET /api/symbols') return files.libraries.map(library=>({library,refs:[...walk(library)].filter(p=>p.endsWith('.sym'))}));
    if(key==='GET /api/tools') return tools.list();
    if(key==='GET /api/assistant/account') return assistant.account();
    const result=/^\/api\/simulate\/([^/]+)\/(op|raw|stop)$/.exec(u.pathname);
    if(result) {
      const r=run(result[1]);
      if(req.method==='GET' && result[2]==='op') {r.requireResult();return r.op;}
      if(req.method==='GET' && result[2]==='raw') return r.raw(q.get('file'));
      if(req.method==='POST' && result[2]==='stop') {r.job.stop();return {ok:true};}
    }
    if(req.method!=='POST' && req.method!=='PUT') throw new HttpError(404,'Unknown endpoint');
    const b=await body(req);
    if(key==='POST /api/workspace/pdk') {
      const name=string(b.pdk,'pdk');library=undefined;
      if(!pdks().includes(name)) throw new HttpError(400,'Unknown PDK');
      const next=new Tcl(o.root,path.join(o.assets,'symbols'),name);
      files.libraries.splice(0,files.libraries.length,...next.paths);
      tcl=next;
      o.pdk=name;
      return {pdk:name};
    }
    const name=()=>string(b.path,'path');
    const text=b.text===undefined?undefined:string(b.text,'text');
    if(key==='PUT /api/file') {
      if(b.baseMtime!==null && typeof b.baseMtime!=='number') throw new HttpError(400,'Expected baseMtime');
      const revision=b.baseRevision===undefined?undefined:string(b.baseRevision,'baseRevision');
      const saved=files.save(name(),string(text,'text'),b.baseMtime,revision);watch(files.readPath(name()));return saved;
    }
    if(key==='POST /api/netlist') {
      const {doc,...result}=design(files,tcl,name(),text,string(b.format,'format') as NetlistFormat,b.lvs===true);
      return result;
    }
    if(key==='POST /api/simulate') {
      return simulate(name(),text,b.simulator,b.confirmHash as string);
    }
    if(key==='POST /api/assistant/login') return assistant.login(string(b.method,'method'));
    if(key==='POST /api/assistant/stop') return assistant.stop();
    if(key==='POST /api/assistant/message') {
      const schematic=string(b.schematic,'schematic'),file=files.destination(name());
      if(!Array.isArray(b.selection) || !b.selection.every(s=>typeof s==='string')) throw new HttpError(400,'Invalid selection');
      const doc=parseSch(schematic),resolve=symbolResolver(files);
      const r=b.runId ? run(b.runId) : latestRun.get(file);
      const config=path.join(files.root,'.ohmbench/config.json');
      const model=fs.existsSync(config)?JSON.parse(files.read(config).text).model:undefined;
      library ??= files.libraries.flatMap(dir=>[...walk(dir)].filter(p=>p.endsWith('.sym')));
      const context=circuitText(file,doc,resolve,b.selection,library,r && {log:r.log,measures:r.measures,op:r.op,failed:!!r.error});
      return assistant.message({file,text:string(text,'text'),context,script:new EditScript(doc,resolve,file),model:model===undefined?undefined:string(model,'model'),careful:b.careful===true});
    }
    const action=/^\/api\/tools\/([\w-]+)\/([\w-]+)$/.exec(u.pathname);
    if(req.method==='POST' && action) {
      const [,id,verb]=action;
      tools.template(id!,verb!,b.confirmHash as string);
      if((id==='ngspice' || id==='xyce') && verb==='simulate' && name().endsWith('.sch')) {
        const {runId}=simulate(name(),text,id,b.confirmHash as string,event=>{
          send(event);
          if(event.type==='sim.log') send({type:'tool.log',jobId:event.runId,line:event.line});
          if(event.type==='sim.done') send({type:'tool.done',jobId:event.runId,exitCode:event.exitCode,summary:event.error ?? event.raws.join(', ')});
        });
        return {jobId:runId};
      }
      const dir=files.directory(path.join(files.directory('simulation'),randomUUID()));
      const values:Record<string,string>={dir,report:path.join(dir,'lvs.out')};
      if(b.runId && (id==='gaw' || id==='gtkwave')) {
        const r=run(b.runId);
        if(!r.raws.length) throw new HttpError(404,'This run has no raw output');
        values.path=files.readPath(path.join(r.dir,r.raws[0]!));
      } else if(b.path!==undefined) values.path=files.readPath(name());
      if(values.path?.endsWith('.sch')) {
        if(id==='iverilog' || id==='ghdl') values.path=design(files,tcl,name(),text,id==='ghdl'?'vhdl':'verilog').file;
        if(id==='magic' || id==='klayout') {
          const layout=(id==='magic'?['.mag']:['.gds','.gdsii','.oas']).map(ext=>values.path!.slice(0,-4)+ext).find(p=>fs.existsSync(p));
          if(!layout) throw new HttpError(404,'Supply a layout path or place a matching layout beside the schematic');
          values.path=files.readPath(layout);
        }
      }
      if(id==='netgen') {
        values.lvs=design(files,tcl,name(),text,'spice',true).file;
        const stem=values.path!.replace(/\.sch$/i,'');
        const extracted=b.extracted ?? ['.ext.spice','.extracted.spice','.layout.spice'].map(ext=>stem+ext).find(p=>fs.existsSync(p));
        if(!extracted) throw new HttpError(400,'Supply an extracted netlist path in extracted');
        values.extracted=files.readPath(string(extracted,'extracted netlist'));
        const pdkSetup=o.pdk && process.env.PDK_ROOT && path.join(process.env.PDK_ROOT,o.pdk,'libs.tech/netgen',o.pdk+'_setup.tcl');
        values.setup=b.setup ? files.readPath(string(b.setup,'setup')) : (pdkSetup && fs.existsSync(pdkSetup) ? fs.realpathSync(pdkSetup) : 'nosetup');
      }
      return tools.launch(id!,verb!,values,b.confirmHash as string);
    }
    throw new HttpError(404,'Unknown endpoint');
  }
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
    try {
      const u=new URL(req.url!,'http://127.0.0.1');
      if(u.pathname.startsWith('/api/')) {
        verify(req,req.headers['x-ohmbench-token']);
        const r=await route(req,u);
        res.setHeader('Content-Type',Buffer.isBuffer(r)?'application/octet-stream':'application/json');
        res.end(Buffer.isBuffer(r)?r:JSON.stringify(r));return;
      }
      const cookie=req.headers.cookie?.split(/;\s*/).find(c=>c.startsWith(cookieName+'='))?.slice(cookieName.length+1);
      const supplied=u.searchParams.get('token') ?? req.headers['x-ohmbench-token'];
      verify(req,supplied ?? cookie,supplied===undefined?assetToken:token);
      if(u.pathname==='/tools/review') {
        res.setHeader('Content-Security-Policy',"default-src 'none'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
        res.setHeader('Content-Type','text/html; charset=utf-8');
        if(req.method==='POST') {
          if(req.headers.origin!=='http://'+authority) throw new HttpError(403,'Expected same-origin confirmation');
          tools.approve(string(u.searchParams.get('hash'),'hash'));
          res.end('<title>ohmbench</title><p>Commands approved. Return to the editor and retry the tool.</p>');return;
        }
        if(req.method!=='GET') throw new HttpError(405,'Expected GET');
        const {hash,config}=tools.review();
        const commands=JSON.stringify(config,null,2).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
        res.end('<title>Workspace tool commands</title><h1>Workspace tool commands</h1><p>These programs run with your user permissions.</p><pre>'+commands+'</pre>'+
          (hash?'<form method="post" action="/tools/review?hash='+hash+'"><button>Approve these commands</button></form>':''));return;
      }
      if(req.method!=='GET') throw new HttpError(405,'Expected GET');
      if(u.searchParams.has('token')) res.setHeader('Set-Cookie',cookieName+'='+assetToken+'; HttpOnly; SameSite=Strict; Path=/');
      const root=fs.realpathSync(webRoot),file=fs.realpathSync(path.join(root,decodeURIComponent(u.pathname==='/'?'index.html':u.pathname)));
      if(!inside(root,file)) throw new HttpError(403,'Outside web assets');
      const mime:Record<string,string>={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.svg':'image/svg+xml','.png':'image/png','.woff2':'font/woff2','.ico':'image/x-icon','.json':'application/json'};
      res.setHeader('Content-Type',mime[path.extname(file)] ?? 'application/octet-stream');res.end(new Files(root).bytes(file).bytes);
    } catch(e) {
      const err=e as NodeJS.ErrnoException;
      res.statusCode=e instanceof HttpError?e.status:err.code==='ENOENT'?404:400;
      res.setHeader('Content-Type','application/json');res.end(JSON.stringify({error:err.message,...e instanceof TrustRequired?{hash:e.hash,commands:e.commands}:{}}));
    }
  });
  server.on('upgrade',(req,socket,head)=>{
    try {const u=new URL(req.url!,'http://127.0.0.1');
      verify(req,u.searchParams.get('token'));if(u.pathname!=='/ws') throw Error();
      ws.handleUpgrade(req,socket,head,c=>ws.emit('connection',c));
    } catch {socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');}
  });
  const listen=(s:typeof commands.server,port:number)=>new Promise<void>((resolve,reject)=>{
    s.once('error',reject);s.listen(port,'127.0.0.1',()=>{s.removeListener('error',reject);resolve();});
  });
  await listen(server,o.port);
  authority='127.0.0.1:'+(server.address() as {port:number}).port;
  cookieName='ohmbench_'+(server.address() as {port:number}).port;
  if(o.commandPort!==undefined) try {await listen(commands.server,o.commandPort);} catch(e) {server.close();throw e;}
  const params=new URLSearchParams({token});if(o.initialFile) params.set('file',o.initialFile);
  return {commandPort:o.commandPort===undefined?undefined:(commands.server.address() as {port:number}).port,url:'http://'+authority+'/?'+params,close:()=>{
    for(const [p,cb] of watched)fs.unwatchFile(p,cb);
    assistant.close();tools.close();for(const r of sim.values())r.job.stop();
    commands.close();for(const c of ws.clients)c.terminate();ws.close();server.close();server.closeAllConnections();
  }};
}
