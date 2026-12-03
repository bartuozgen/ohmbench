import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {expect,it} from 'vitest';
import {compileSetup,editableSetup} from './TestSetup';
import {applyOps,loadSymbol,netlist,parseRaw,parseSch,writeSch} from './coreAdapter';
import {instances} from './model';
import {inspectEnvironment} from './environment';
const packageDir=fileURLToPath(new URL('../',import.meta.url));
const source=(p:string)=>readFileSync(new URL('../../../'+p,import.meta.url),'utf8');
const available=spawnSync('ngspice',['-v'],{stdio:'ignore'}).status===0;
it('regenerates exactly once and removes outputs for disabled analyses',()=>{
  const lines=['.param V=1','.ac dec 10 1 10k','.tran 1n 1u','.meas tran peak MAX v(out)'];
  const generated=compileSetup(lines);
  expect(compileSetup(generated)).toEqual(generated);
  const next=compileSetup(editableSetup(generated).map(l=>l.startsWith('.tran')?'* ohmbench disabled '+l:l));
  expect(next.filter(l=>l.startsWith('write '))).toHaveLength(1);
  expect(next).not.toContain('meas tran peak MAX v(out)');
});
it.skipIf(!available)('round-trips a test setup and runs the RC example with native ngspice',()=>{
  const doc=parseSch(source('examples/rc_lowpass.sch'));
  const lib=new Map(instances(doc).map(r=>[r.symbol,loadSymbol(r.symbol,r.symbol,source('symbols/'+r.symbol))]));
  const resolve=(ref:string)=>lib.get(ref)??null;
  const commands=compileSetup(['.ac dec 10 10 10Meg','.meas ac gain FIND vm(out) AT=1k','* ohmbench spec gain > 0.9']);
  const edited=applyOps(doc,[{op:'set_prop',instance:'Analysis',key:'name',value:'OHMBENCH_TEST'},{op:'set_prop',instance:'OHMBENCH_TEST',key:'value',value:commands.join('\n')}],resolve,'rc_lowpass.sch');
  const loaded=parseSch(writeSch(edited)),env=inspectEnvironment(loaded);
  expect(env.states).toHaveLength(1);expect(env.outputs).toHaveLength(1);
  const deck=netlist(loaded,resolve,()=>null,{format:'spice',topPath:'rc_lowpass.sch',topName:'rc_lowpass'});
  const temp=mkdtempSync(join(packageDir,'.test-run-'));
  try{
    writeFileSync(join(temp,'input.cir'),deck.text);
    const log=execFileSync('ngspice',['-n','-b','input.cir'],{cwd:temp,encoding:'utf8',timeout:10000});
    expect(log).toMatch(/gain\s*=\s*9\.98\d*e-01/i);
    const [data]=parseRaw(readFileSync(join(temp,'ohmbench_ac_0.raw')));
    expect(data?.points).toBe(61);expect(data?.complex).toBe(true);
  }finally{rmSync(temp,{recursive:true,force:true});}
});
