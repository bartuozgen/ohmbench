import fs from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {build as esbuild} from 'esbuild';
import {build as vite} from 'vite';
import {assets,bundle,out,webBuild,webConfig} from './bundle.mjs';

await fs.mkdir(out,{recursive:true});
await Promise.all([esbuild(bundle),vite({configFile:webConfig,build:webBuild}),assets()]);
execFileSync('tar',['-czf',path.join(path.dirname(out),'ohmbench.tar.gz'),'-C',path.dirname(out),'ohmbench']);
