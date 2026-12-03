import {describe,it,expect,afterEach,beforeEach} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Files} from './files.ts';
import {Tcl} from './tcl.ts';
describe('workspace files',()=>{
  let dir:string,root:string,lib:string,files:Files;
  beforeEach(()=>{
    dir=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-files-'));
    root=path.join(dir,'work');lib=path.join(dir,'lib');
    fs.mkdirSync(root);fs.mkdirSync(lib);files=new Files(root,[fs.realpathSync(lib)]);
  });
  afterEach(()=>fs.rmSync(dir,{force:true,recursive:true}));
  it('preserves bytes and mode across atomic saves and rejects stale revisions',()=>{
    const text='v {xschem version=3.4.5}\r\n';
    const {mtime}=files.save('a.sch',text,null);
    fs.chmodSync(path.join(root,'a.sch'),0o640);
    const ino=fs.statSync(path.join(root,'a.sch')).ino;
    files.save('a.sch',text,mtime);
    expect(files.read('a.sch').text).toBe(text);
    const stat=fs.statSync(path.join(root,'a.sch'));expect(stat.mode&0o777).toBe(0o640);expect(stat.ino).not.toBe(ino);
    expect(()=>files.save('a.sch','damage',null)).toThrow('changed');
    expect(()=>files.save('a.sch','damage',1)).toThrow('changed');
  });
  it('resolves library first and bars symlink and sibling-prefix escapes',()=>{
    fs.writeFileSync(path.join(lib,'r.sym'),'library');files.save('r.sym','local',null);
    expect(files.read(files.resolve('r.sym','a.sch')!).text).toBe('library');
    fs.symlinkSync(dir,path.join(root,'escape'));
    fs.writeFileSync(path.join(dir,'outside'),'outside');
    expect(()=>files.read('escape/outside')).toThrow('Outside');
    expect(()=>files.save('escape/outside','damage',undefined)).toThrow('Outside');
    fs.symlinkSync(path.join(dir,'outside'),path.join(root,'link'));
    expect(()=>files.save('link','damage',undefined)).toThrow('Symbolic');
    expect(()=>files.save(path.join(lib,'r.sym'),'damage',undefined)).toThrow('Outside');
  });
  it('evaluates workspace variables and only exposes permitted Tcl file operations',()=>{
    fs.writeFileSync(path.join(root,'xschemrc'),'set MODELS_NGSPICE [file join $env(PDK_ROOT) models]\nset XSCHEM_LIBRARY_PATH $env(PDK_ROOT)');
    const tcl=new Tcl(root,root,undefined,'tclsh',{PDK_ROOT:lib});
    expect(tcl.paths).toContain(fs.realpathSync(lib));
    expect(tcl.run('subst {.lib $MODELS_NGSPICE typical}')).toBe('.lib '+lib+'/models typical');
    expect(tcl.run('expr {7*6}')).toBe('42');
    for(const script of ['exec true','open /dev/null','socket localhost 1','source /dev/null','file delete victim','interp invokehidden {} exec true']) expect(()=>tcl.run(script)).toThrow();
  });
  it('falls back when tclsh is missing',()=>{
    fs.writeFileSync(path.join(root,'xschemrc'),'set XSCHEM_LIBRARY_PATH "$env(PDK_ROOT)"');
    expect(new Tcl(root,root,undefined,path.join(dir,'missing'),{PDK_ROOT:lib}).paths).toContain(fs.realpathSync(lib));
  });
});
