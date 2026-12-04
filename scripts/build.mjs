import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {build as esbuild} from 'esbuild';
import {build as vite} from 'vite';
import {assets,bundle,out,webBuild,webConfig} from './bundle.mjs';

await fs.mkdir(path.dirname(out),{recursive:true});
const stage=await fs.mkdtemp(path.join(path.dirname(out),'.release-'));
const release=path.join(stage,'ohmbench');
try {
  await fs.mkdir(release);
  await Promise.all([
    esbuild({...bundle,outfile:path.join(release,'ohmbench.mjs')}),
    vite({configFile:webConfig,build:{...webBuild,outDir:path.join(release,'web')}}),
    assets(release)
  ]);
  const bsdTar=execFileSync('tar',['--version'],{encoding:'utf8'}).includes('bsdtar');
  const ownership=bsdTar?['--uid','0','--gid','0','--uname','root','--gname','root']:['--owner=0','--group=0','--numeric-owner'];
  const tarball=path.join(stage,'ohmbench.tar.gz');
  execFileSync('tar',[...ownership,'--no-xattrs','-czf',tarball,'-C',stage,'ohmbench'],{env:{...process.env,COPYFILE_DISABLE:'1'}});
  await fs.cp(release,out,{recursive:true});
  await fs.rename(tarball,path.join(path.dirname(out),'ohmbench.tar.gz'));
} finally {
  await fs.rm(stage,{recursive:true,force:true});
}
