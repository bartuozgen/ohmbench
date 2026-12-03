import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {serve} from './server.ts';

async function main(args:string[]) {
  let target:string|undefined,port=0,commandPort:number|undefined,pdk=process.env.PDK,open=true;
  while(args.length) {
    const arg=args.shift()!;
    if(arg==='--help' || arg==='-h') {
      console.log('ohmbench [dir|file.sch] [--port N] [--no-open] [--pdk NAME] [--command-port N]\nThe optional loopback command port is unauthenticated and disabled by default.');return;
    }
    if(arg==='--no-open') open=false;
    else if(arg==='--port' || arg==='--command-port') {
      const value=args.shift();
      if(!value || !/^\d+$/.test(value) || Number(value)>65535 || (arg==='--command-port' && Number(value)===0)) throw Error('Invalid '+arg);
      if(arg==='--port')port=Number(value);else commandPort=Number(value);
    } else if(arg==='--pdk') {pdk=args.shift();if(!pdk || !/^[\w-]+$/.test(pdk)) throw Error('Expected PDK name');}
    else if(arg.startsWith('-') || target) throw Error('Unexpected argument '+arg);
    else target=arg;
  }
  const file=fs.realpathSync(target ?? '.');
  const directory=fs.statSync(file).isDirectory();
  if(!directory && !file.endsWith('.sch')) throw Error('Expected a directory or .sch file');
  if(pdk) process.env.PDK=pdk;
  const token=process.env.OHMBENCH_DEV_TOKEN;
  delete process.env.OHMBENCH_DEV_TOKEN;
  const app=await serve({token,root:directory?file:path.dirname(file),initialFile:directory?undefined:path.basename(file),assets:path.dirname(fileURLToPath(import.meta.url)),port,commandPort,pdk});
  console.log(app.url);
  if(commandPort) console.error('Unauthenticated command port listening on 127.0.0.1:'+commandPort);
  if(open) {
    const launcher=spawn(process.platform==='darwin'?'open':'xdg-open',[app.url],{stdio:'ignore',detached:true});
    launcher.on('error',()=>console.error('Open the printed URL in a browser.'));launcher.unref();
  }
  process.once('SIGINT',app.close);process.once('SIGTERM',app.close);
}
main(process.argv.slice(2)).catch(e=>{console.error(e.message);process.exitCode=1;});
