import type { SchDocument,InstanceRecord } from './coreAdapter';
import { attrs } from './attrs';
import { instances,nameOf } from './model';
export const analyses=['op','dc','ac','tran','noise'] as const;
export type Analysis=typeof analyses[number];
export const managedName='OHMBENCH_TEST';
export const blocks=(doc:SchDocument)=>instances(doc).filter(r=>/(^|\/)(code|code_shown)\.sym$/.test(r.symbol));
export const blockText=(r:InstanceRecord)=>attrs(r.props).value??'';
export function inspectEnvironment(doc:SchDocument) {
  const vars:{name:string;value:string;block:string;index:number}[]=[],outputs:{name:string;expression:string;analysis:string;spec:string;block:string;index:number}[]=[],corners:string[]=[],temperatures:{block:string;index:number;value:string;active:boolean}[]=[];
  const states:{block:string;index:number;type:Analysis;args:string;enabled:boolean;control:boolean}[]=[];
  const specs=new Map<string,string>();
  for(const r of blocks(doc)){
    const lines=blockText(r).split(/\r?\n/);
    let control=false,generated=false;
    lines.forEach((line,index)=>{
      const text=line.trim(),uncomment=text.replace(/^\* ohmbench disabled /,'');
      if(text==='* ohmbench begin run commands'){generated=true;return;}
      if(text==='* ohmbench end run commands'){generated=false;return;}
      if(generated)return;
      if(/^\.control$/i.test(text))control=true;
      if(/^\.endc$/i.test(text))control=false;
      const analysis=(control?/^(op|dc|ac|tran|noise)\b\s*(.*)$/i:/^\.(op|dc|ac|tran|noise)\b\s*(.*)$/i).exec(uncomment);
      if(analysis)states.push({block:nameOf(r),index,type:analysis[1]!.toLowerCase() as Analysis,args:analysis[2]!,enabled:text===uncomment,control});
      if(/^\.param\s/i.test(text))for(const m of text.slice(6).matchAll(/([\w.]+)\s*=\s*('[^']*'|\{[^}]*\}|"[^"]*"|[^\s]+)/g))vars.push({name:m[1]!,value:m[2]!,block:nameOf(r),index});
      const out=/^\.?meas(?:ure)?\s+(\w+)\s+(\S+)\s+(.+)$/i.exec(text);
      if(out)outputs.push({name:out[2]!,analysis:out[1]!,expression:out[3]!,spec:'',block:nameOf(r),index});
      const spec=/^\* ohmbench spec (\S+) (.+)$/.exec(text);if(spec)specs.set(spec[1]!,spec[2]!);
      const temp=/^(\.temp|\* ohmbench temperature)\s+(.+)$/i.exec(text);
      if(temp)temperatures.push({block:nameOf(r),index,value:temp[2]!.trim(),active:temp[1]!.toLowerCase()==='.temp'});
      if(/^\.lib\s+/i.test(text))corners.push(text.slice(5).trim());
    });
  }
  for(const o of outputs)o.spec=specs.get(o.name)??'';
  return {vars,outputs,corners,states,temperatures};
}
export function checkSpec(spec:string,value:number|undefined){
  if(value==null)return '—';
  const m=/^\s*(<=|>=|<|>|=)\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*$/i.exec(spec);
  if(!m)return '—';const n=Number(m[2]);
  return (m[1]==='<'?value<n:m[1]==='>'?value>n:m[1]==='<='?value<=n:m[1]==='>='?value>=n:value===n)?'Pass':'Fail';
}

export function setParameter(line:string,name:string,value:string) {
  return line.replace(/([\w.]+)(\s*=\s*)('[^']*'|\{[^}]*\}|"[^"]*"|[^\s]+)/g,(whole,key,equals)=>key===name?key+equals+value:whole);
}

export function removeParameter(line:string,name:string) {
  const remaining=line.replace(/(^\s*\.param\s+|\s+)([\w.]+)\s*=\s*('[^']*'|\{[^}]*\}|"[^"]*"|[^\s]+)/gi,
    (whole,separator,key)=>key===name?(/^\s*\.param/i.test(separator)?separator:''):whole);
  return /^\s*\.param\s*$/i.test(remaining)?'':remaining;
}
