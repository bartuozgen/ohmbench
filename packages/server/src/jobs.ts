import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Files, HttpError, walk } from './files.ts';
import type { WsEvent } from './protocol.ts';

export type Send = (event: WsEvent) => void;
export class Job {
  child?: ChildProcess;
  stopped = false;
  stop() {
    this.stopped = true;
    const pid = this.child?.pid;
    if (!pid) return;
    const kill = (signal: NodeJS.Signals) => { try { process.kill(-pid, signal); } catch {} };
    kill('SIGTERM');
    const timer = setTimeout(() => kill('SIGKILL'), 1000);
    timer.unref();
  }
  run(command:string, args:string[], cwd:string, line:(s:string)=>void, env = process.env): Promise<number> {
    if (this.stopped) return Promise.reject(Error('Cancelled'));
    return new Promise((resolve,reject) => {
      const child = this.child = spawn(command,args,{cwd,env,detached:true,stdio:['ignore','pipe','pipe']});
      for (const stream of [child.stdout!, child.stderr!]) createInterface({input:stream}).on('line', line);
      child.once('error',reject);
      child.once('close', code => { this.child = undefined; resolve(code ?? 1); });
    });
  }
}
const numeric = '[-+]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][-+]?\\d+)?';
const measure = new RegExp('^\\s*([\\w.$:-]+)\\s*=\\s*('+numeric+')(?:\\s|$)');

const deckFailure = /^\s*error\b\s*[:,]?\s*(?:(?:could not|can't|cannot) (?:find|open) (?:include|library) file|incomplete (?:or empty )?netlist|unknown subckt|mal\s*formed\b)/i;
const fatalDiagnostic = /^\s*(?:error\b\s*[:,]?\s*)?(?:fatal|panic)\b/i;
const runDiagnostic = /^\s*(?:error\b|warning\b|.*: no such command|.*simulation(?:\(s\))? aborted|timestep too small|doAnalyses:.*failed|measure\s+.*failed|.*out of range for sqrt)/i;
export interface Op {devices:Record<string,Record<string,number>>; nodes:Record<string,number>}
export class Simulation {
  readonly id = randomUUID();
  readonly job = new Job();
  readonly measures: Record<string,number> = Object.create(null);
  readonly op: Op = {devices:Object.create(null), nodes:Object.create(null)};
  readonly log: string[] = [];
  error?: string;
  finished = false;
  requireResult() {
    if (this.error) throw new HttpError(422, 'Simulation failed: ' + this.error);
    if (!this.finished) throw new HttpError(409, 'Simulation is still running');
  }
  raws: string[] = [];
  readonly dir: string;
  constructor(readonly files: Files, readonly send:Send, private environment:NodeJS.ProcessEnv = {}) {
    this.dir = files.directory(path.join(files.directory('simulation'),this.id));
  }
  private line(s:string) {
    this.log.push(s.slice(0,8192));
    if (this.log.length > 150) this.log.shift();
    this.send({type:'sim.log',runId:this.id,line:s});
  }
  async start(deck:string, simulator:'ngspice'|'xyce', initFiles:string[], command?:string, args?:string[],sourceFile?:string) {
    let error: string | undefined;
    let invalidDeck: string | undefined;
    let fatal: string | undefined;
    let diagnostic: string | undefined;
    let warning: string | undefined;
    let exitCode = 1;
    const reported = new Set<string>();
    try {
      const write = (name:string, data:string) => this.files.save(path.join(this.dir,name),data,undefined);
      // ngspice `source` treats quotes as part of the filename, so paths with spaces cannot be sourced. Inline instead.
      const init = initFiles.filter(s=>fs.statSync(s,{throwIfNoEntry:false})?.isFile()).map(s=>fs.readFileSync(s,'utf8'));
      const cpus=os.availableParallelism?.() ?? os.cpus().length;
      write('.spiceinit',[...init,'set num_threads='+Math.min(8,cpus || 1),''].join('\n'));
      if(sourceFile) deck=this.resolveIncludes(deck,sourceFile);
      const ng = simulator === 'ngspice';
      const env = {...process.env,...this.environment, SPICE_USERINIT_DIR:this.dir};
      const hasControl = /^\s*\.control\b/im.test(deck);
      let input = ng ? deck.replace(/^([ \t]*\.control\b[^]*?)(^[ \t]*\.endc\b)/gim,(_,block:string,end:string)=>{
        if (/^[ \t]*write\b/im.test(block) || !/^[ \t]*(?:run|op|ac|tran|dc|noise)\b/im.test(block)) return block+end;
        const quit=/^[ \t]*(?:quit|exit)\b/im.exec(block);
        const index=quit?.index ?? block.length;
        return block.slice(0,index)+'write result.raw all\n'+block.slice(index)+end;
      }) : deck;
      // Older batch-mode ngspice falls through to its implicit analysis after .endc.
      const outside=input.replace(/^[ \t]*\.control\b[^]*?^[ \t]*\.endc\b/gim,'');
      if(ng && hasControl && !/^\s*\.(?:op|tran|ac|dc|noise|tf|pz|sens|disto|four)\b/im.test(outside)) {
        input=input.replace(/^([ \t]*\.endc\b)(?![^]*^[ \t]*\.control\b)/im,'quit\n$1');
      }
      write('input.cir',input);
      const defaultArgs = ng ? ['-b',...hasControl ? [] : ['-r','result.raw'],'input.cir'] : ['-r','result.raw','input.cir'];
      exitCode = await this.job.run(command ?? (ng?'ngspice':'Xyce'),args ?? defaultArgs,this.dir,s=>{
        const invalid = deckFailure.test(s);
        const abort = fatalDiagnostic.test(s);
        const report = runDiagnostic.test(s);
        const isWarning = /^\s*warning\b/i.test(s);
        if (invalid) invalidDeck ??= s;
        if (abort) fatal ??= s;
        if (report && isWarning) warning ??= s;
        if (report && !isWarning && !abort) diagnostic ??= s;
        this.line(!invalid && !abort && report && !isWarning ? 'Warning: '+s.trim() : s);
        const raw=/^\s*(?:binary|ascii) raw file "([^"]+)"\s*$/i.exec(s);
        if(raw) reported.add(path.relative(this.dir,path.resolve(this.dir,raw[1]!)));
        const m = measure.exec(s);
        if (m) this.measures[m[1]!] = Number(m[2]);
      },env);
      this.raws = [...walk(this.dir,'',true)].filter(n=>
        (n.toLowerCase().endsWith('.raw') || reported.has(n)) && fs.statSync(path.join(this.dir,n)).size > 0);
      const producedData = this.raws.length > 0 || Object.keys(this.measures).length > 0;
      if (invalidDeck) error = invalidDeck;
      else if (exitCode !== 0) error = diagnostic ?? fatal ?? warning ?? 'Simulator exited with code '+exitCode;
      else if (fatal) error = fatal;
      else if (!producedData) error = diagnostic ?? warning ?? 'Simulator produced no data';
      if (ng && !this.job.stopped && !error) {
        try { await this.operatingPoint(deck,command ?? 'ngspice',env); }
        catch(e) { this.line('Operating point unavailable: '+(e as Error).message); }
      }
    } catch(e) { error = (e as Error).message; }
    if (this.job.stopped) error = 'Cancelled';
    this.error = error;
    this.finished = true;
    this.send({type:'sim.done',runId:this.id,exitCode:error ? exitCode || 1 : 0,raws:this.raws,measures:this.measures,error,warning:error?undefined:diagnostic});
  }
  private resolveIncludes(deck:string,sourceFile:string) {
    return deck.replace(/^([ \t]*\.(?:inc(?:lude)?|lib)[ \t]+)(?:"([^"\n]+)"|'([^'\n]+)'|([^\s]+))([^\n]*)$/gim,
      (line:string,prefix:string,double:string,single:string,bare:string,rest:string)=>{
        const ref=double ?? single ?? bare;
        if(prefix.trim().toLowerCase()==='.lib' && (!rest.trim() || /^\s+[$;]/.test(rest))) return line;
        if (path.isAbsolute(ref)) return line;
        const local=path.resolve(path.dirname(sourceFile),ref);
        const found=fs.existsSync(local) && fs.statSync(local).isFile() ? this.files.readPath(local) : this.files.resolve(ref,sourceFile);
        // ngspice may still find it through the sourcepath that a PDK .spiceinit sets.
        if(!found) return line;
        if(/["\r\n]/.test(found)) throw Error('Invalid SPICE include filename');
        return prefix+'"'+found+'"'+rest;
      });
  }
  private async operatingPoint(deck:string, cmd:string, env:NodeJS.ProcessEnv) {
    const circuit = deck.replace(/^\s*\.control\b[^]*?^\s*\.endc\b[^\n]*/gim,'').replace(/^\s*\.(?:end|tran|ac|dc|op|noise|tf|pz|sens|meas(?:ure)?|save|print|plot|four)\b[^\n]*(?:\n\+[^\n]*)*/gim,'');
    const diagnostic = async (control:string, line:(s:string)=>void) => {
      this.files.save(path.join(this.dir,'op.cir'),circuit+'\n.control\n'+control+'\nquit\n.endc\n.end\n',undefined);
      if (await this.job.run(cmd,['-b','op.cir'],this.dir,line,env)) throw Error('ngspice operating point failed');
    };
    const names = new Set<string>();
    await diagnostic('listing e',s=>{
      const m = /^\s*\d+\s*:\s*([mqjdn][\w.:+-]*)\s+/i.exec(s);
      if(m) names.add(m[1]!);
    });
    const fields = ['gm','gds','id','ids','vgs','vds','vth','von','vdsat','gmbs','ib','ig','ic','vbe','vce'];
    const queries = [...names].flatMap(name=>['echo ohmbench-device '+name,'show '+name+' : '+fields.join(' ')]);
    const value = new RegExp('^\\s*('+fields.join('|')+')\\s+('+numeric+')\\s*$','i');
    const node = new RegExp('^([^\\s@=]+)\\s*=\\s*('+numeric+')$');
    let device:string|undefined;
    await diagnostic(['set numdgt=15','save all','op','print all',...queries].join('\n'),s=>{
      if(s.startsWith('ohmbench-device ')) {device=s.slice('ohmbench-device '.length);return;}
      if(device) {
        const v=value.exec(s);
        if(v) (this.op.devices[device] ??= Object.create(null))[v[1]!.toLowerCase()]=Number(v[2]);
      } else {
        const v=node.exec(s);
        if(v && !v[1]!.endsWith('#branch')) this.op.nodes[v[1]!]=Number(v[2]);
      }
    });
    for(const dev of Object.values(this.op.devices)) {
      if(dev.id === undefined && dev.ids !== undefined) dev.id = dev.ids;
      if(dev.vth === undefined && dev.von !== undefined) dev.vth = dev.von;
    }
  }
  raw(name?:string|null) {
    this.requireResult();
    const names=name ? [name] : this.raws;
    if (!names.length || names.some(n=>!this.raws.includes(n))) throw new HttpError(404,'Raw output unavailable');
    const output=new Files(this.files.readPath(this.dir));
    return Buffer.concat(names.map(n=>output.bytes(n).bytes));
  }
}
