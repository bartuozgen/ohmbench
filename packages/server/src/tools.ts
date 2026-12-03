import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { Files, HttpError } from './files.ts';
import { Job, type Send } from './jobs.ts';
import { words } from './commands.ts';

interface Template { command:string; args:string[] }
type Catalog = Record<string,Record<string,Template>>;
function tool(command:string, ...args:string[]) { return {command,args}; }
const [editor,...editorArgs]=words(process.env.VISUAL || process.env.EDITOR || (process.platform==='darwin'?'open -t':'xdg-open'));
const defaults: Catalog = {
  xschem:{open:tool('xschem','{path}'),netlist:tool('xschem','-n','-q','-x','-o','{dir}','{path}')},
  gaw:{open:tool('gaw','{path}')}, gtkwave:{open:tool('gtkwave','{path}')},
  magic:{open:tool('magic','{path}')}, klayout:{open:tool('klayout','{path}')},
  netgen:{lvs:tool('netgen','-batch','lvs','{lvs}','{extracted}','{setup}','{report}')},
  iverilog:{compile:tool('iverilog','-o','{dir}/output.vvp','{path}')},
  ghdl:{analyze:tool('ghdl','-a','{path}')}, xyce:{simulate:tool('Xyce','-r','result.raw','{path}')},
  ngspice:{simulate:tool('ngspice','-b','{path}')}, editor:{open:tool(editor!,...editorArgs,'{path}')}
};
function locate(cmd:string,root:string) {
  if(!path.isAbsolute(cmd) && cmd.includes(path.sep)) cmd=path.resolve(root,cmd);
  const paths = path.isAbsolute(cmd) ? [cmd] : (process.env.PATH ?? '').split(path.delimiter).filter(path.isAbsolute).map(p=>path.join(p,cmd));
  for(const p of paths) try { fs.accessSync(p,fs.constants.X_OK); if(fs.statSync(p).isFile()) return p; } catch {}
  return null;
}
export class TrustRequired extends HttpError {
  constructor(readonly hash:string, readonly commands:Catalog) { super(428,'Open /tools/review in this browser to review and approve the workspace tool commands, then retry.'); }
}
export class Tools {
  private jobs = new Set<Job>();
  constructor(private files:Files, private send:Send, private trustDir=path.join(os.homedir(),'.config/ohmbench')) {}
  review() {
    const config:Catalog = Object.create(null);
    const file = path.join(this.files.root,'.ohmbench/tools.json');
    if (!fs.existsSync(file)) return {config,hash:''};
    const raw = this.files.read(file).text;
    const input = JSON.parse(raw);
    for (const [id, actions] of Object.entries(input)) {
      if (!Object.hasOwn(defaults,id) || !actions || typeof actions !== 'object') throw Error('Invalid tool '+id);
      config[id] = Object.create(null);
      for (const [action,t] of Object.entries(actions)) {
        if (!Object.hasOwn(defaults[id]!,action) || !t || typeof t.command !== 'string' || !t.command || !Array.isArray(t.args) || !t.args.every((v:unknown)=>typeof v==='string')) throw Error('Invalid tool template for '+id);
        config[id]![action] = {command:t.command,args:t.args};
      }
    }
    return {config,hash:createHash('sha256').update(this.files.root+'\0'+raw).digest('hex')};
  }
  list() {
    const {config} = this.review();
    return Object.entries(defaults).map(([id,actions])=>{
      const t = Object.values({...actions,...config[id]})[0]!;
      const file = locate(t.command,this.files.root);
      return {id,label:id==='xyce'?'Xyce':id,path:file,available:!!file,actions:Object.keys(actions)};
    });
  }
  approve(hash:string) {
    const current=this.review();
    if (!hash || current.hash!==hash) throw new HttpError(409,'Tool configuration changed. Review the current commands.');
    fs.mkdirSync(this.trustDir,{recursive:true,mode:0o700});
    try {fs.writeFileSync(path.join(this.trustDir,hash),'',{mode:0o600,flag:'wx'});}
    catch(e) {if((e as NodeJS.ErrnoException).code!=='EEXIST') throw e;}
  }
  template(id:string,action:string,confirm?:string) {
    if (!Object.hasOwn(defaults,id) || !Object.hasOwn(defaults[id]!,action)) throw new HttpError(404,'Unknown tool action');
    const {config,hash} = this.review();
    const t = config[id]?.[action];
    if (!t) return {template:defaults[id]![action]!,custom:false};
    const trusted = path.join(this.trustDir,hash);
    if (!fs.existsSync(trusted)) {
      if (confirm !== hash) throw new TrustRequired(hash,config);
      this.approve(hash);
    }
    const executable=locate(t.command,this.files.root);
    if(!executable) throw new HttpError(404,'Executable unavailable: '+t.command);
    return {template:{...t,command:executable},custom:true};
  }
  expand(t:Template, values:Record<string,string>) {
    return t.args.map(arg=>arg.replace(/\{(\w+)\}/g,(_,k:string)=>{
      if (!Object.hasOwn(values,k)) throw new HttpError(400,'Missing tool argument '+k);
      return values[k]!;
    }));
  }
  launch(id:string,action:string,values:Record<string,string>,confirm?:string) {
    const {template} = this.template(id,action,confirm);
    const cmd = locate(template.command,this.files.root);
    if (!cmd) throw new HttpError(404,'Executable unavailable: '+template.command);
    const args = this.expand(template,values);
    const jobId = randomUUID(), job = new Job();
    this.jobs.add(job);
    let summary = '';
    const inspect = (line:string) => {
      if (/circuits? (?:match|do not match)|netlists? (?:match|do not match)|mismatch|property errors/i.test(line)) summary = line.trim();
    };
    void job.run(cmd,args,values.dir!,line=>{
      inspect(line);
      this.send({type:'tool.log',jobId,line});
    }).then(code=>{
      if (id==='netgen' && fs.existsSync(values.report!)) this.files.read(values.report!).text.split('\n').forEach(inspect);
      this.send({type:'tool.done',jobId,exitCode:code,summary:summary || 'Exited with code '+code});
    }).catch(e=>this.send({type:'tool.done',jobId,exitCode:1,summary:e.message})).finally(()=>this.jobs.delete(job));
    return {jobId};
  }
  close() { for(const job of this.jobs) job.stop(); }
}
