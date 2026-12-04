import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import type { Send } from './jobs.ts';
import type { EditScript } from '@ohmbench/core';
import { AnswerStream, instructions } from './circuit.ts';

interface Account {email?:string;planType?:string}
interface Limits {ordinaryUsageAllowed?:boolean;rateLimits?:{primary?:{usedPercent:number;resetsAt:number|null};rateLimitReachedType?:string|null}}
interface Notice {threadId?:string;turnId?:string;delta?:string;item?:{type:string;text:string};turn?:{id:string;status:string;error?:{message?:string;codexErrorInfo?:unknown}}}
export interface Request {file:string;text:string;context:string;script:EditScript;model?:string;careful?:boolean}
interface Turn {request:Request;thread:string;id:string;turn:string;stream:AnswerStream;answer:string;failed:string[];repaired:boolean}
const defaultModel='gpt-6.2-sol';
/** Codex features whose tools and instructions would only lengthen the prompt. */
const unused=['apps','multi_agent','shell_tool','plugins','browser_use','computer_use','image_generation','goals','skill_search','sleep_tool','in_app_browser','code_mode_host'];
export class Assistant {
  private child?:ChildProcessWithoutNullStreams;
  private ready?:Promise<void>;
  private dir?:string;
  private seq=0;
  private pending = new Map<number,{resolve:(v:unknown)=>void;reject:(e:Error)=>void}>();
  private history = new Map<string,string[]>();
  private spare?:Promise<string>;
  private known?:{error:string|null};
  private active?:Turn;
  private starting=false;
  constructor(private send:Send,private command='codex',private args=['app-server']) {}
  private rpc<T>(method:string,params:unknown):Promise<T> {
    const id=++this.seq;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error('Codex request timed out'));},30000);
      this.pending.set(id,{resolve:v=>{clearTimeout(timer);resolve(v as T);},reject:e=>{clearTimeout(timer);reject(e);}});
      this.child!.stdin.write(JSON.stringify({id,method,params})+'\n');
    });
  }
  private ensure() {
    if(this.ready) return this.ready;
    this.dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohmbench-codex-'));
    const child=this.child=spawn(this.command,this.args,{cwd:this.dir,stdio:'pipe'});
    child.stdin.on('error',()=>{});
    child.stderr.resume();
    const down=(e:Error)=>{
      if(this.child!==child) return;
      for(const p of this.pending.values()) p.reject(e);
      this.pending.clear(); this.spare=undefined; this.known=undefined; this.ready=undefined; this.child=undefined;
      if(this.active) this.finish(this.active,e.message);
      if(this.dir) fs.rmSync(this.dir,{recursive:true,force:true});
    };
    child.once('error',e=>down(Error((e as NodeJS.ErrnoException).code==='ENOENT'?'Codex CLI is missing':'Cannot start Codex CLI')));
    child.once('close',()=>down(Error('Codex app-server closed')));
    createInterface({input:child.stdout}).on('line',line=>{
      try {
        const msg=JSON.parse(line);
        if(msg.method && msg.id!==undefined) {
          child.stdin.write(JSON.stringify({id:msg.id,error:{code:-32601,message:'Tool requests disabled'}})+'\n');
        } else if(msg.method) this.notice(msg.method,msg.params ?? {});
        else {
          const p=this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if(msg.error) {
            const message=String(msg.error.message);
            p?.reject(Error(/limit|quota/i.test(message)?'Codex usage limit reached':/login|sign.?in|authenticat/i.test(message)?'Sign in to Codex':'Codex app-server request failed'));
          } else p?.resolve(msg.result);
        }
      } catch { child.kill(); }
    });
    this.ready=this.rpc('initialize',{clientInfo:{name:'ohmbench',title:'ohmbench',version:'0.1.0'},capabilities:{experimentalApi:true}}).then(()=>{
      child.stdin.write('{"method":"initialized"}\n');
    }).catch(e=>{child.kill();throw e;});
    return this.ready;
  }
  async account() {
    const account=await this.readAccount();
    this.known=account;
    if(!account.error) void this.thread().catch(()=>{});
    return account;
  }
  private async readAccount() {
    const empty={available:false,signedIn:false,email:null,plan:null,usedPercent:null,resetsAt:null,error:null};
    try {
      await this.ensure();
      const {account}=await this.rpc<{account:Account|null}>('account/read',{refreshToken:false});
      const limits=account ? await this.rpc<Limits>('account/rateLimits/read',{}).catch(()=>undefined) : undefined;
      const window=limits?.rateLimits?.primary;
      return {...empty,available:true,signedIn:!!account,email:account?.email ?? null,plan:account?.planType ?? null,usedPercent:window?.usedPercent ?? null,resetsAt:window?.resetsAt ?? null,
        error:!account?'Sign in to Codex':(limits?.ordinaryUsageAllowed===false || (limits?.ordinaryUsageAllowed==null && limits?.rateLimits?.rateLimitReachedType))?'Codex usage limit reached':null};
    } catch(e) {return {...empty,error:(e as Error).message};}
  }
  async login(method:string) {
    if(method!=='device' && method!=='browser') throw Error('Unknown login method');
    await this.ensure();
    const r=await this.rpc<{authUrl?:string;verificationUrl?:string;userCode?:string}>('account/login/start',{type:method==='device'?'chatgptDeviceCode':'chatgpt'});
    return {authUrl:r.authUrl,verificationUrl:r.verificationUrl,userCode:r.userCode};
  }
  /** Starting a thread takes a moment, so one is kept ready for the next request. */
  private thread() {
    const thread=this.spare ??= this.rpc<{thread:{id:string}}>('thread/start',{cwd:this.dir,sandbox:'read-only',approvalPolicy:'never',model:defaultModel,serviceTier:'priority',ephemeral:true,
      baseInstructions:instructions,config:{web_search:'disabled',mcp_servers:{},...Object.fromEntries(unused.map(name=>['features.'+name,false]))}}).then(r=>r.thread.id);
    thread.catch(()=>{if(this.spare===thread) this.spare=undefined;});
    return thread;
  }
  private start(turn:Turn,text:string) {
    const {model,careful}=turn.request;
    return this.rpc<{turn:{id:string}}>('turn/start',{threadId:turn.thread,cwd:this.dir,approvalPolicy:'never',sandboxPolicy:{type:'readOnly',networkAccess:false},model:model ?? defaultModel,
      effort:careful?'medium':'low',serviceTier:'priority',summary:'none',input:[{type:'text',text,text_elements:[]}]});
  }
  async message(request:Request) {
    if(this.active || this.starting) throw Error('An assistant turn is already active');
    this.starting=true;
    try {
      // The server reports a spent limit or a lost sign-in by itself; asking first would delay every answer.
      if(!this.known || this.known.error) await this.account();
      if(this.known!.error) throw Error(this.known!.error);
      await this.ensure();
      const thread=await this.thread();this.spare=undefined;
      const id=randomUUID();
      const turn:Turn={request,thread,id,turn:'',answer:'',failed:[],repaired:false,stream:new AnswerStream(text=>{
        turn.answer+=text;this.send({type:'assistant.delta',turnId:id,text});
      },command=>{
        turn.answer+=command+'\n';
        let error:string|undefined;
        try {request.script.run(command);} catch(e) {error=(e as Error).message;turn.failed.push(command+'\n  '+error);}
        this.send({type:'assistant.edit',turnId:id,command,error,ops:request.script.ops.slice()});
      })};
      this.active=turn;
      const past=this.history.get(request.file) ?? [];
      const r=await this.start(turn,[...(past.length?['Earlier in this conversation (the circuit below already includes the edits that were kept):\n'+past.join('\n')]:[]),request.context,'Request: '+request.text].join('\n\n'));
      // A short answer may already be complete and its corrections under way.
      if(!turn.repaired) turn.turn ||= r.turn.id;
      return {turnId:id};
    } catch(e) {this.active=undefined;throw e;} finally {this.starting=false;}
  }
  private finish(turn:Turn,error?:string) {
    this.active=undefined;
    turn.stream.finish();
    const past=this.history.get(turn.request.file) ?? [];
    this.history.set(turn.request.file,[...past,'User: '+turn.request.text.slice(0,1000)+'\nYou: '+turn.answer.trim().slice(0,1500)].slice(-4));
    this.send({type:'assistant.done',turnId:turn.id,ops:turn.request.script.ops.slice(),simulate:turn.request.script.simulate,error});
    if(this.child) void this.thread().catch(()=>{});
  }
  private notice(method:string,p:Notice) {
    if(method==='account/login/completed' || method==='account/updated') this.known=undefined;
    if(method==='account/login/completed' || method==='account/updated' || method==='account/rateLimits/updated') this.send({type:'assistant.account'});
    const a=this.active;
    if(!a || p.threadId!==a.thread) return;
    const id=p.turnId ?? p.turn?.id;
    if(!id || (a.turn && id!==a.turn)) return;
    a.turn=id;
    if(method==='item/agentMessage/delta') {
      a.stream.push(p.delta ?? '');
      if(a.answer.length>1_000_000) this.child?.kill();
    }
    if(method==='turn/completed') {
      const status=p.turn?.status,detail=p.turn?.error;
      if(status!=='completed') {
        const limit=/usageLimit/i.test(JSON.stringify(detail ?? {}));
        if(limit) this.known=undefined;
        return this.finish(a,limit?'Codex usage limit reached':status==='interrupted'?'Stopped':'Codex turn failed'+(detail?.message?': '+detail.message.slice(0,300):''));
      }
      a.stream.finish();
      if(!a.failed.length || a.repaired) return this.finish(a);
      // The model sees only now what did not work. One more try usually settles it.
      const failed=a.failed.join('\n');
      a.repaired=true;a.failed=[];a.turn='';
      this.start(a,'These commands failed and changed nothing:\n'+failed+'\nAll others were applied. Write corrected commands for the failed ones only.').then(r=>{a.turn ||= r.turn.id;},e=>{if(this.active===a) this.finish(a,(e as Error).message);});
    }
  }
  async stop() {
    if(this.active?.turn) await this.rpc('turn/interrupt',{threadId:this.active.thread,turnId:this.active.turn});
    return {ok:true};
  }
  close() { this.child?.kill(); }
}
