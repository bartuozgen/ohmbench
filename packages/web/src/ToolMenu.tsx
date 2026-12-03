import {useState} from 'react';
import type {Tool,Workspace} from './api';
interface Props {tools:Tool[];workspace?:Workspace;path:string;runId?:string;hasWave:boolean;connected:boolean;launch(id:string,action:string,input:string,extracted?:string,setup?:string):Promise<void>}
export function ToolMenu(p:Props){
  const [input,choose]=useState(p.path),[extracted,setExtracted]=useState(''),[setup,setSetup]=useState(''),[error,setError]=useState(''),[pending,setPending]=useState(false);
  const options=[...new Set([p.path,...p.workspace?.files.map(f=>f.path)??[]])].filter(Boolean);
  async function action(t:Tool,a:string){setPending(true);try{await p.launch(t.id,a,input,extracted||undefined,setup||undefined);}catch(e){setError(String(e));}finally{setPending(false);}}
  return <><label className="field">Input file<select value={input} onChange={e=>choose(e.target.value)}>{!options.length&&<option value="">No workspace files</option>}{options.map(v=><option key={v}>{v}</option>)}</select></label>
  <div className="choices">{p.tools.length?p.tools.map(t=><section key={t.id}><b>{t.label}</b> <span className="hint">{t.available?t.path:'Unavailable'}</span>
    {t.available&&t.id==='netgen'&&<><label className="field">Extracted netlist<select value={extracted} onChange={e=>setExtracted(e.target.value)}><option value="">Select file</option>{options.map(v=><option key={v}>{v}</option>)}</select></label>
    <label className="field">Setup file<select value={setup} onChange={e=>setSetup(e.target.value)}><option value="">Default</option>{options.map(v=><option key={v}>{v}</option>)}</select></label></>}
    <div className="actions">{t.actions.map(a=><button key={a} className="btn" disabled={pending||!p.connected||!t.available||(!input&&!p.hasWave)||(t.id==='netgen'&&!extracted)} onClick={()=>void action(t,a)}>{a}</button>)}</div></section>):<p>No tools reported by the workspace server.</p>}</div>{error&&<p role="alert">{error}</p>}</>;
}
