import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root=fileURLToPath(new URL('../',import.meta.url));
export const out=path.resolve(process.env.OHMBENCH_BUILD_DIR || path.join(root,'build'),'ohmbench');
export const bundle={
  entryPoints:[path.join(root,'packages/server/src/main.ts')],outfile:path.join(out,'ohmbench.mjs'),
  platform:'node',format:'esm',target:'node18',bundle:true,
  // ws uses CommonJS built-ins and optional native extensions.
  banner:{js:`import {createRequire as __createRequire} from 'node:module';const require=__createRequire(import.meta.url);`},
  define:{'process.env.WS_NO_BUFFER_UTIL':'"1"','process.env.WS_NO_UTF_8_VALIDATE':'"1"'},
  external:['bufferutil','utf-8-validate']
};
export const webConfig=path.join(root,'packages/web/vite.config.ts');
export const webBuild={outDir:path.join(out,'web'),emptyOutDir:true,target:'es2020'};
export async function assets(){
  await fs.mkdir(path.join(out,'bin'),{recursive:true});
  for(const name of ['symbols','examples']) {
    await fs.cp(path.join(root,name),path.join(out,name),{recursive:true,filter:async src=>!(await fs.lstat(src)).isSymbolicLink()});
  }
  await fs.copyFile(path.join(root,'scripts/start'),path.join(out,'bin/ohmbench'));
  await fs.chmod(path.join(out,'bin/ohmbench'),0o755);
  try {await fs.copyFile(path.join(root,'LICENSE'),path.join(out,'LICENSE'));} catch(e){if(e.code!=='ENOENT')throw e;}
}
