import {analyses,type Analysis} from './environment';

const analysisLine=/^\.(op|ac|dc|tran|noise)\b/i;
const measureLine=/^\.meas(?:ure)?\s+(\w+)\b/i;
const start='* ohmbench begin run commands';
const end='* ohmbench end run commands';

export function compileSetup(lines:string[]):string[] {
  const generated=lines.indexOf(start);
  if(generated>=0){
    const stop=lines.indexOf(end,generated);
    if(stop<0)throw Error('The generated test commands have an incomplete end marker.');
    lines=[...lines.slice(0,generated),...lines.slice(stop+1)];
  }
  const enabled=lines.filter(line=>analysisLine.test(line.trim()));
  if(!enabled.length)return lines;
  const commands=[start,'.control'];
  for(const [i,line] of enabled.entries()){
    const analysis=line.trim().slice(1).split(/\s/)[0]!.toLowerCase() as Analysis;
    if(!analyses.includes(analysis))continue;
    commands.push(line.trim().slice(1));
    for(const output of lines)if(measureLine.exec(output.trim())?.[1]?.toLowerCase()===analysis)commands.push(output.trim().slice(1));
    commands.push('write ohmbench_'+analysis+'_'+i+'.raw all');
  }
  commands.push('quit','.endc',end);
  return [...lines,...commands];
}
export function editableSetup(lines:string[]) {
  const a=lines.indexOf(start),b=lines.indexOf(end,a);
  return a>=0&&b>a?[...lines.slice(0,a),...lines.slice(b+1)]:lines;
}
