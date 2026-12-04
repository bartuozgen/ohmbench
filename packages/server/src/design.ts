import {symbolSource} from './symbol-source.ts';
import path from 'node:path';
import fs from 'node:fs';
import {parseSch,loadSymbol,netlist} from '@ohmbench/core';
import type {SymbolDef,SymbolResolver,SchematicResolver,NetlistFormat} from '@ohmbench/core';
import type {Files} from './files.ts';
import type {Tcl} from './tcl.ts';

export function symbolResolver(files:Files):SymbolResolver {
  const symbols=new Map<string,SymbolDef>();
  return (ref,from)=>{
    const key=JSON.stringify([ref,from]);
    const cached=symbols.get(key);
    if(cached) return cached;
    const source=symbolSource(files,ref,from);
    if(!source)return null;
    const def=loadSymbol(ref,source.path,source.text);
    symbols.set(key,def);
    return def;
  };
}

export function design(files:Files,tcl:Tcl,name:string,text:string|undefined,format:NetlistFormat,lvs=false,simulator='ngspice') {
  const extensions={spice:'spice',verilog:'v',vhdl:'vhdl',spectre:'scs',tedax:'tdx'};
  if(!Object.hasOwn(extensions,format)) throw Error('Unknown netlist format');
  const topPath=text===undefined || fs.existsSync(path.resolve(files.root,name)) ? files.readPath(name) : files.destination(name);
  const topName=path.parse(topPath).name;
  const doc=parseSch(text ?? files.read(topPath).text);
  const evalResults=new Map<string,string>();
  const resolveSymbol=symbolResolver(files);
  const resolveSchematic:SchematicResolver=(ref,from)=>{
    const p=files.resolve(ref,from);return p?{path:p,doc:parseSch(files.read(p).text)}:null;
  };
  const result=netlist(doc,{format,lvs,topPath,topName,evalTcl:s=>{
    if(!evalResults.has(s)) evalResults.set(s,tcl.run(s,simulator));
    return evalResults.get(s)!;
  }},resolveSymbol,resolveSchematic);
  const file=path.join(files.directory('simulation'),topName+(lvs?'.lvs':'')+'.'+extensions[format]);
  files.save(file,result.text,undefined);
  return {...result,file,doc};
}
