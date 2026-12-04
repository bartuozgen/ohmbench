import {it,expect} from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Files} from './files.ts';
import {symbolSource} from './symbol-source.ts';
import {parseSch,symbolReference} from '@ohmbench/core';

it('passes expanded generator arguments as data and confines the interpreter',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'cell-generator-'));
  try{
    const files=new Files(dir);
    files.save('res.tcl','puts "K {type=resistor template=\\"value=[lindex $argv 0]\\"}"',null);
    const r=parseSch('C {res.tcl(@value\\\\)} 0 0 0 0 {name=R1 value=1k}').records[0]!;
    if(r.kind!=='instance')throw Error('Missing resistor');
    expect(symbolSource(files,symbolReference(r),'')?.text).toContain('value=1k');
    files.save('denied.tcl','open file w',null);
    expect(()=>symbolSource(files,'denied.tcl()','')).toThrow('generator failed');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

it('accepts the stdout forms of puts without exposing other channels',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'generator-stdout-'));
  try {
    const files=new Files(dir);
    files.save('cell.tcl',[
      'puts {v {}}',
      'puts -nonewline {K }',
      'puts -nonewline stdout {{type=label}}',
      'puts stdout {}',
      'puts stderr {generator diagnostic}',
    ].join('\n'),null);
    expect(symbolSource(files,'cell.tcl()','')?.text).toBe('v {}\nK {type=label}\n');
    for(const command of ['puts file1 text','puts -nonewline file1 text','puts stdout extra text']){
      files.save('cell.tcl',command,undefined);
      expect(()=>symbolSource(files,'cell.tcl()','')).toThrow('unsupported output channel');
    }
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

it('uses a generated supply label at its pin instead of a cached wire name',async()=>{
  const {design}=await import('./design.ts');
  const {Tcl}=await import('./tcl.ts');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'generated-label-'));
  try{
    const files=new Files(dir);
    files.save('tier.tcl',[
      'puts {K {type=label}}',
      'puts {B 5 -1 -1 1 1 {name=A}}',
    ].join('\n'),null);
    files.save('load.sym','K {type=resistor format="@name @pinlist @value"}\nB 5 -1 -1 1 1 {name=A}',null);
    const tcl=new Tcl(dir,dir,undefined,'tclsh',{HOME:dir});
    const result=design(files,tcl,'test.sch',String.raw`N 0 0 20 0 {lab=old}
C {load.sym} 20 0 0 0 {name=R1 value=1k}
C {tier.tcl(@lab\\\\)} 0 0 0 0 {lab=VDD}`,'spice');
    expect(result.diagnostics).toEqual([]);
    expect(result.text).toContain('R1 VDD 1k\n');
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
