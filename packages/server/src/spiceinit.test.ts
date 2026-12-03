import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {expect,test} from 'vitest';
import {Files} from './files.ts';
import {Simulation} from './jobs.ts';

test.skipIf(spawnSync('ngspice',['--version']).error)('a PDK startup file under a path with spaces is applied',async()=>{
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'ohm bench ')));
  const init=path.join(root,'pdk spiceinit');
  fs.writeFileSync(init,'set ohmbench_marker=1234\n');
  const events:any[]=[];
  const run=new Simulation(new Files(root,[]),e=>events.push(e));
  await run.start('* t\nV1 a 0 1\nR1 a 0 1k\n.control\necho marker $ohmbench_marker\nop\nwrite t.raw all\nquit 0\n.endc\n.end\n','ngspice',[init]);
  const log=events.filter(e=>e.type==='sim.log').map(e=>e.line).join('\n');
  expect(log).toContain('marker 1234');
  expect(events.find(e=>e.type==='sim.done')?.raws.length).toBeGreaterThan(0);
  fs.rmSync(root,{recursive:true,force:true});
});
