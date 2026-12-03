import {spawn} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs/promises';
import {randomBytes,randomUUID} from 'node:crypto';
import {context} from 'esbuild';
import {build} from 'vite';
import {assets,bundle,out,root,webBuild,webConfig} from './bundle.mjs';

const args=process.argv.slice(2);
if(!args.includes('--port')) args.push('--port','3001');
const token=randomBytes(32).toString('hex');
const script=`let last;
async function poll(){
  try{
    const r=await fetch('/__reload',{cache:'no-store'});
    if(r.ok){
      const id=await r.text();
      if(last && id!==last) location.reload();
      last=id;
    }
  }catch{}
  setTimeout(poll,800);
}
poll();`;
async function notify(){
  await fs.mkdir(webBuild.outDir,{recursive:true});
  const temp=path.join(webBuild.outDir,randomUUID());
  await fs.writeFile(temp,randomUUID());
  await fs.rename(temp,path.join(webBuild.outDir,'__reload'));
}
await assets();
async function buildWeb() {
  await build({
    configFile:webConfig,build:webBuild,
    plugins:[{name:'ohmbench-web-reload',transformIndexHtml(){return [{tag:'script',children:script,injectTo:'body'}]}}]
  });
  await notify();
}
async function fingerprint(file) {
  const stat=await fs.lstat(file);
  if(!stat.isDirectory()) return file+':'+stat.size+':'+stat.mtimeMs;
  const children=await fs.readdir(file);
  return (await Promise.all(children.sort().map(n=>fingerprint(path.join(file,n))))).join('\n');
}
const sources=['packages/web/src','packages/web/index.html','packages/web/vite.config.ts','packages/core/src'];
const signature=()=>Promise.all(sources.map(p=>fingerprint(path.join(root,p)))).then(parts=>parts.join('\n'));
let previous=await signature(), rebuilding=false,child,closing=false;
await buildWeb();
const watch=setInterval(async()=>{
  if(rebuilding || closing)return;
  rebuilding=true;
  try {
    const current=await signature();
    if(current!==previous){previous=current;await buildWeb();}
  } catch(e){console.error(e.message);}
  finally{rebuilding=false;}
},500);
async function stop(){
  if(!child || child.exitCode!==null || child.signalCode!==null) return;
  const done=new Promise(resolve=>child.once('exit',resolve));
  child.kill('SIGTERM');
  await done;
}
const server=await context({...bundle,plugins:[{name:'server-reload',setup(builder){
  builder.onEnd(async result=>{
    if(result.errors.length || closing)return;
    const restart=!!child;
    await stop();
    if(closing)return;
    child=spawn(process.execPath,[path.join(out,'ohmbench.mjs'),...args,...(restart?['--no-open']:[])],{
      stdio:'inherit',env:{...process.env,OHMBENCH_DEV_TOKEN:token}
    });
    await notify();
  });
}}]});
await server.watch();
async function close(){closing=true;clearInterval(watch);await Promise.all([server.dispose(),stop()]);}
process.once('SIGINT',close);process.once('SIGTERM',close);
