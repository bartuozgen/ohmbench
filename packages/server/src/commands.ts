import net from 'node:net';
import {randomUUID} from 'node:crypto';
import type {Send} from './jobs.ts';
import type {Files} from './files.ts';

export function words(line:string) {
  const result:string[]=[];
  let i=0;
  while(i<line.length) {
    if(/\s/.test(line[i]!)) {i++;continue;}
    let word='';
    const first=line[i];
    if(first==='"' || first==='{') {
      const close=first==='"'?'"':'}';
      let depth=1;
      i++;
      while(i<line.length && depth) {
        const c=line[i++]!;
        if(first==='{' && c==='{') depth++;
        if(c===close && --depth===0) break;
        if(first==='"' && c==='\\' && i<line.length) word+=line[i++];
        else word+=c;
      }
      if(depth || (i<line.length && !/\s/.test(line[i]!))) throw Error('Invalid quoted argument');
    } else {
      while(i<line.length && !/\s/.test(line[i]!)) word+=line[i++];
    }
    result.push(word);
  }
  return result;
}
export class Commands {
  private pending=new Map<string,(value:string)=>void>();
  private sockets=new Set<net.Socket>();
  server:net.Server;
  constructor(private files:Files, private send:Send,private connected:()=>boolean,private headless:(args:string[])=>string) {
    this.server=net.createServer(socket=>{
      this.sockets.add(socket); socket.setEncoding('utf8');
      socket.on('error',()=>socket.destroy());
      socket.on('close',()=>this.sockets.delete(socket));
      let buf='', queue=Promise.resolve();
      socket.on('data',chunk=>{
        buf+=chunk;
        if(buf.length>65536) {socket.destroy();return;}
        let end;
        while((end=buf.indexOf('\n'))>=0) {
          const line=buf.slice(0,end); buf=buf.slice(end+1);
          queue=queue.then(async()=>{
            try { if(!socket.destroyed) socket.write((await this.command(line)).replace(/[\r\n]+/g,' ')+'\n'); }
            catch(e) {socket.write('error '+(e as Error).message+'\n');}
          });
        }
      });
    });
  }
  private async command(line:string) {
    const [prefix,...args]=words(line);
    const [cmd,sub]=args;
    const allowed=(args.length===1 && ['netlist','simulate','save','zoom_full'].includes(cmd!))
      || (args.length===2 && ((cmd==='get' && sub==='current_name') || cmd==='load'))
      || (sub==='instance' && ({getprop:4,setprop:5,select:3} as Record<string,number>)[cmd!]===args.length);
    if(prefix!=='xschem' || !allowed) throw Error('Unsupported command');
    if(cmd==='load') args[1]=this.files.readPath(sub!);
    if(!this.connected()) return this.headless(args);
    const id=randomUUID();
    return new Promise<string>(resolve=>{
      const timer=setTimeout(()=>this.reply(id,'error Editor timed out'),10000);
      this.pending.set(id,result=>{clearTimeout(timer);resolve(result);});
      this.send({type:'remote.command',id,command:args});
    });
  }
  reply(id:string,result:string) {this.pending.get(id)?.(result);this.pending.delete(id);}
  close() {for(const id of this.pending.keys()) this.reply(id,'error Server closed');for(const s of this.sockets)s.destroy();this.server.close();}
}
