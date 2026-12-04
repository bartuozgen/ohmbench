import {useState} from 'react';
import {inspectEnvironment,analyses,blocks,blockText,managedName,checkSpec,setParameter,removeParameter,type Analysis} from './environment';
import {edit,nameOf,type Library} from './model';
import type {SchDocument} from './coreAdapter';
import {compileSetup,editableSetup} from './TestSetup';
import {fmt} from './waves';
const syntax:Record<Analysis,string>={op:'',dc:'source start stop step',ac:'dec points start stop',tran:'step stop',noise:'v(output) source dec points start stop'};
export function TestEnvironment({doc,lib,path,commit,measures,error,running,canRun,run,stop,plot}:{doc:SchDocument;lib:Library;path:string;commit(d:SchDocument):void;measures:Record<string,number>;error(s:string):void;running:boolean;canRun:boolean;run():void;stop():void;plot():void}){
  const env=inspectEnvironment(doc),[add,setAdd]=useState(''),[value,setValue]=useState(''),[spec,setSpec]=useState(''),[name,setName]=useState(''),[analysis,setAnalysis]=useState<Analysis>('tran');
  function update(block:string,change:(lines:string[])=>string[]){
    try{const r=blocks(doc).find(b=>nameOf(b)===block);
      if(!r&&doc.records.some(r=>r.kind==='instance'&&nameOf(r)===block))throw Error('The test block name is in use.');
      const original=r?blockText(r).split('\n'):[];
      const lines=change(block===managedName?editableSetup(original):original);
      const text=(block===managedName?compileSetup(lines):lines).join('\n');
      commit(edit(doc,[r?{op:'set_prop',instance:block,key:'value',value:text}:{op:'add_instance',symbol:'devices/code_shown.sym',x:Math.ceil((Math.max(0,...doc.records.map(r=>'x' in r?r.x:'x2' in r?r.x2:0))+100)/10)*10,y:0,props:{name:block,value:text,only_toplevel:'true'}}],lib,path));
    }catch(e){error(String(e));}
  }
  function append(){
    if(/[\r\n]/.test(value+name+spec))return error('Enter a single SPICE statement.');
    if((add==='Parameter'||add==='Output')&&!/^[A-Za-z_]\w*$/.test(name))return error('Enter a SPICE identifier.');
    if(add==='Output'&&env.outputs.some(o=>o.name===name)||add==='Parameter'&&env.vars.some(v=>v.name===name))return error('This name is already in use.');
    if(add==='Temperature'&&!Number.isFinite(Number(value)))return error('Enter a temperature in degrees Celsius.');
    if(add==='Output'&&spec&&checkSpec(spec,0)==='—')return error('Use a numeric comparison such as < 0.001.');
    let line='';
    if(add==='Output')line='.meas '+analysis+' '+name+' '+value+(spec?'\n* ohmbench spec '+name+' '+spec:'');
    else if(add==='Parameter')line='.param '+name+'='+value;
    else if(add==='Temperature'){if(env.temperatures.some(t=>t.value===value))return error('This temperature is already listed.');line=(env.temperatures.some(t=>t.active)?'* ohmbench temperature ':'.temp ')+value;}
    else line='.'+add+(value?' '+value:'');
    const source=add==='Output'?env.states.find(s=>s.enabled&&s.type===analysis):undefined;
    if(add==='Output'&&!source)return error('Enable this analysis before adding a measure.');
    if(source?.control){
      update(source.block,lines=>{
        const next=lines.findIndex((l,i)=>i>source.index&&/^(op|ac|dc|tran|noise|quit|exit|write|\.endc)\b/i.test(l.trim()));
        const at=next<0?lines.length:next;
        return [...lines.slice(0,at),...line.slice(1).split('\n'),...lines.slice(at)];
      });
    }else update(source?.block??managedName,lines=>[...lines,line]);
    setAdd('');
  }
  function selectCorner(block:string,index:number){
    try{
      const ops=blocks(doc).flatMap(r=>{
        const source=blockText(r).split('\n'),name=nameOf(r);
        let changed=false;
        for(const t of env.temperatures.filter(t=>t.block===name)){
          const active=t.block===block&&t.index===index;
          if(active===t.active)continue;
          source[t.index]=(active?'.temp ':'* ohmbench temperature ')+t.value;changed=true;
        }
        return changed?[{op:'set_prop' as const,instance:r.id,key:'value',value:source.join('\n')}]:[];
      });
      commit(edit(doc,ops,lib,path));
    }catch(e){error(String(e));}
  }
  function removeAnalysis(block:string,index:number){update(block,lines=>lines.filter((_,i)=>i!==index));}
  function changeOutput(out:typeof env.outputs[number],expression:string|null,spec=out.spec){
    if(expression!==null&&!expression.trim())return error('Enter a measure expression.');
    if(/[\r\n]/.test((expression??'')+spec))return error('Enter a single SPICE statement.');
    if(spec&&checkSpec(spec,0)==='—')return error('Use a numeric comparison such as < 0.001.');
    const marker='* ohmbench spec '+out.name+' ';
    update(out.block,lines=>{
      const rewritten=lines.flatMap((line,i)=>{
        if(i===out.index){
          if(expression===null)return [];
          const prefix=/^\s*\.?meas(?:ure)?\s+\S+\s+\S+\s+/i.exec(line)?.[0];
          if(!prefix)throw Error('The measure changed. Reopen the output.');
          return [prefix+expression.trim()];
        }
        return line.trimStart().startsWith(marker)?[]:[line];
      });
      if(expression!==null&&spec)rewritten.push(marker+spec.trim());
      return rewritten;
    });
  }
  function begin(s:string){setAdd(s);setValue('');setName('');setSpec('');}
  return <section className="tbbody" aria-label="Analog test environment">
    <div className="actions"><button className="btn primary" disabled={!canRun&&!running} onClick={running?stop:run}>{running?'Stop':'Run'}</button><button className="btn" onClick={plot}>Plot results</button></div>
    <div className="tbrow">
    <div className="tbcard"><div className="cardh">Analyses <select aria-label="Add analysis" value="" onChange={e=>e.target.value==='op'?update(managedName,l=>[...l,'.op']):begin(e.target.value)}>
      <option value="">Add…</option>{analyses.map(a=><option key={a}>{a}</option>)}</select></div><table className="tt"><tbody>{analyses.flatMap(type=>{
      const matching=env.states.filter(s=>s.type===type);
      if(!matching.length)return [<tr key={type}><td><input aria-label={'Enable '+type} type="checkbox" checked={add===type} onChange={()=>type==='op'?update(managedName,l=>[...l,'.op']):add===type?setAdd(''):begin(type)}/></td><td>{type}</td><td className="hint">{syntax[type]||'Operating point'}</td></tr>];
      return matching.map(s=><tr key={s.block+s.index}><td><input aria-label={'Enable '+type} type="checkbox" checked={s.enabled} onChange={()=>update(s.block,lines=>lines.map((l,i)=>i!==s.index?l:s.enabled?'* ohmbench disabled '+l.trim():l.trim().replace(/^\* ohmbench disabled /,'')))}/></td><td>{type}</td><td>{type!=='op'&&<input aria-label={type+' arguments'} key={s.args} defaultValue={s.args} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={e=>{const v=e.target.value.trim();if(v&&v!==s.args)update(s.block,lines=>lines.map((l,i)=>i===s.index?(s.enabled?'':'* ohmbench disabled ')+(s.control?'':'.')+type+' '+v:l));}}/>}</td><td><button title={'Delete '+type+' analysis'} onClick={()=>removeAnalysis(s.block,s.index)}>−</button></td></tr>);
    })}</tbody></table></div>
    <div className="tbcard"><div className="cardh">Design variables <button className="btn link" onClick={()=>begin('Parameter')}>Add</button></div>
    <table className="tt"><thead><tr><th>Name</th><th>Value</th><th/></tr></thead><tbody>{env.vars.map((v,i)=><tr key={i}><td>{v.name}</td><td>
      <input aria-label={v.name+' parameter'} key={v.value} defaultValue={v.value} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}}
        onBlur={e=>{const value=e.target.value.trim();if(value&&value!==v.value)update(v.block,lines=>lines.map((line,n)=>n===v.index?setParameter(line,v.name,value):line));}}/></td>
      <td><button title={'Delete '+v.name} onClick={()=>update(v.block,lines=>lines.flatMap((line,n)=>n===v.index?[removeParameter(line,v.name)].filter(Boolean):[line]))}>−</button></td></tr>)}</tbody></table>
    {!env.vars.length&&<span className="hint">No parameters defined</span>}</div>
    <div className="tbcard"><div className="cardh">Outputs <button className="btn link" onClick={()=>begin('Output')}>Add measure</button></div>
      <table className="tt"><thead><tr>{['Name','Expression','Spec','Value','Result',''].map(v=><th key={v}>{v}</th>)}</tr></thead><tbody>
      {env.outputs.map(o=><tr key={o.block+':'+o.index}><td>{o.name}</td>
        <td><input aria-label={o.name+' expression'} key={o.expression} defaultValue={o.expression} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={e=>{if(e.target.value!==o.expression)changeOutput(o,e.target.value);}}/></td>
        <td><input aria-label={o.name+' specification'} key={o.spec} defaultValue={o.spec} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();}} onBlur={e=>{if(e.target.value!==o.spec)changeOutput(o,o.expression,e.target.value);}}/></td>
        <td>{fmt(measures[o.name])}</td><td>{checkSpec(o.spec,measures[o.name])}</td><td><button title={'Delete '+o.name} onClick={()=>changeOutput(o,null)}>−</button></td>
      </tr>)}</tbody></table></div></div>
    <div className="tbcard"><div className="cardh">Corners <button className="btn link" onClick={()=>begin('Temperature')}>Add temperature</button></div><div className="cchips">
    {env.temperatures.map(t=><label className="cchip" key={t.block+t.index}><input type="radio" name="temperature" checked={t.active} onChange={()=>selectCorner(t.block,t.index)}/>{t.value} °C <button aria-label={'Remove temperature '+t.value} onClick={()=>update(t.block,lines=>lines.filter((_,i)=>i!==t.index))}>−</button></label>)}
    {env.corners.map((c,i)=><span className="cchip" key={i}>{c}</span>)}{!env.corners.length&&!env.temperatures.length&&<span className="hint">Simulator defaults</span>}</div></div>
    {add&&<form className="tbform" onSubmit={e=>{e.preventDefault();append();}} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();setAdd('');}}}><b>{add}</b>{(add==='Output'||add==='Parameter')&&<input autoFocus required aria-label="Name" placeholder="Name" value={name} onChange={e=>setName(e.target.value)}/>}
    {add==='Output'&&<select aria-label="Measure analysis" value={analysis} onChange={e=>setAnalysis(e.target.value as Analysis)}>{['ac','dc','tran'].map(a=><option key={a}>{a}</option>)}</select>}
    <input required aria-label={add+' value'} placeholder={syntax[add as Analysis]|| (add==='Output'?'SPICE measure expression':'Value')} value={value} onChange={e=>setValue(e.target.value)}/>
    {add==='Output'&&<input aria-label="Output specification" placeholder="Numeric spec (optional)" value={spec} onChange={e=>setSpec(e.target.value)}/>}
    <button className="btn">Apply</button><button type="button" className="btn" onClick={()=>setAdd('')}>Cancel</button></form>}
  </section>;
}
