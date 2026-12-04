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
