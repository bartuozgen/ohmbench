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
it('reads a sibling PDK through a library symlink while confining saves and rejecting outside targets',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pdk-links-'));
  try {
    const work=path.join(dir,'work'),pdks=path.join(dir,'pdks'),lib=path.join(pdks,'first'),shared=path.join(pdks,'second');
    for(const d of [work,lib,shared])fs.mkdirSync(d,{recursive:true});
    fs.writeFileSync(path.join(shared,'cell.sym'),'shared');
    fs.symlinkSync(shared,path.join(lib,'cells'));
    const files=new Files(work,[lib],pdks);
    expect(files.read(files.resolve('cells/cell.sym','')!).text).toBe('shared');
    expect(()=>files.save(path.join(lib,'cells/cell.sym'),'changed',undefined)).toThrow('Outside workspace');
    fs.symlinkSync(dir,path.join(lib,'outside'));
    fs.writeFileSync(path.join(dir,'secret'),'private');
    expect(()=>files.resolve('outside/secret','')).toThrow('Outside configured paths');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
it('keeps a workspace rc from granting read access to arbitrary directories',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-rc-path-'));
  try {
    fs.writeFileSync(path.join(root,'xschemrc'),'set XSCHEM_LIBRARY_PATH /');
    const tcl=new Tcl(root,root,undefined,'tclsh',{});
    expect(tcl.paths).toEqual([fs.realpathSync(root)]);
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

it('finds reference cell libraries even when libs.ref also contains a plain file',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-pdk-ref-'));
  try {
    const pdkRoot=path.join(root,'pdks'), kit=path.join(pdkRoot,'test-pdk');
    const tech=path.join(kit,'libs.tech','xschem'), ref=path.join(kit,'libs.ref');
    const cells=path.join(ref,'cells','sym','xschem');
    fs.mkdirSync(tech,{recursive:true});
    fs.mkdirSync(cells,{recursive:true});
    fs.writeFileSync(path.join(ref,'.gitignore'),'');
    const tcl=new Tcl(root,root,'test-pdk','tclsh',{PDK_ROOT:pdkRoot});
    expect(tcl.paths).toContain(fs.realpathSync(cells));
    expect(tcl.paths).toContain(fs.realpathSync(tech));
  } finally {fs.rmSync(root,{recursive:true,force:true});}
});

it('rejects a stale browser revision after an external edit preserves the modification time',()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ohm-revision-'));
  try{
    const files=new Files(root), name='design.sch', file=path.join(root,name), date=new Date(100000);
    const {revision}=files.save(name,'original',null);
    fs.utimesSync(file,date,date);
    const {mtime}=files.read(name);
    fs.writeFileSync(file,'external');
    fs.utimesSync(file,date,date);
    expect(files.read(name).mtime).toBe(mtime);
    expect(()=>files.save(name,'unsaved browser edit',mtime,revision)).toThrow('changed');
    expect(files.read(name).text).toBe('external');
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
