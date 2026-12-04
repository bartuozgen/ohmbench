import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function workspace(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'ohmbench-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  await fs.cp('examples',path.join(dir,'work'),{recursive:true});
  await fs.copyFile(new URL('./fake-app-server.cjs',import.meta.url),path.join(dir,'codex'));
  await fs.chmod(path.join(dir,'codex'),0o755);
  const kits=path.join(dir,'kits');
  await fs.mkdir(path.join(kits,'test-kit','libs.tech','xschem'),{recursive:true});
  const child=spawn(process.execPath,['build/ohmbench/ohmbench.mjs',path.join(dir,'work','rc_lowpass.sch'),'--no-open'],{
    env:{...process.env,HOME:dir,PDK_ROOT:kits,PDK:'',XSCHEM_LIBRARY_PATH:'',PATH:dir+path.delimiter+process.env.PATH},stdio:['ignore','pipe','inherit']
  });
  const exited=once(child,'exit');
  t.after(async()=>{child.kill();await exited;});
  const lines=createInterface({input:child.stdout});
  const url=await Promise.race([once(lines,'line').then(([line])=>new URL(line)),exited.then(()=>{throw Error('Server exited before startup');})]);
  const api=(route,method='GET',body)=>fetch(new URL('/api/'+route,url),{
    method,headers:{'x-ohmbench-token':url.searchParams.get('token'),'content-type':'application/json'},body:JSON.stringify(body)
  });
  return {url,api,root:path.join(dir,'work')};
}
