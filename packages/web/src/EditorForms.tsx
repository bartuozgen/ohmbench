import {useEffect,useRef,useState,type KeyboardEvent,type ReactNode} from 'react';
import type {SchRecord,SymbolDef} from './coreAdapter';
import {attrs} from './attrs';
import {nameOf,type Library} from './model';
import {Preview} from './components';
import {turn,type Mode,type Orientation,type Placement} from './tools';
import type {EditorOptions} from './Schematic';

export const emptyPlacement:Placement={symbol:'',props:{},rows:1,columns:1,rot:0,flip:0};
export type SymbolGroup={library:string;refs:string[]};
export const isForm=(m:string)=>['instance','pin','label','note','properties','manager','options','active','new','symbol','copyfile','files'].includes(m);

export function Floating({title,close,children}:{title:string;close():void;children:ReactNode}){
  const el=useRef<HTMLElement>(null);
  const drag=useRef<{x:number;y:number}|null>(null);
  const [position,setPosition]=useState({x:0,y:0});
  useEffect(()=>{
    const panel=el.current;
    const field=panel?.querySelector<HTMLElement>('[data-initial-focus]')??panel?.querySelector<HTMLElement>('input,textarea,select');
    field?.focus();
    return()=>{if(panel?.contains(document.activeElement))document.querySelector<HTMLCanvasElement>('[data-testid=schematic-canvas]')?.focus();};
  },[]);
  return <section ref={el} className="floating" role="dialog" aria-label={title} style={{translate:position.x+'px '+position.y+'px'}}
    onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();}}}>
    <div className="dialoghead" onPointerDown={e=>{if((e.target as HTMLElement).closest('button'))return;e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,y:e.clientY};}}
      onPointerMove={e=>{if(!drag.current||!el.current)return;const d=drag.current,box=el.current.getBoundingClientRect();
        const dx=Math.max(8-box.left,Math.min(innerWidth-box.right-8,e.clientX-d.x));
        const dy=Math.max(8-box.top,Math.min(innerHeight-box.bottom-8,e.clientY-d.y));
        setPosition(v=>({x:v.x+dx,y:v.y+dy}));drag.current={x:e.clientX,y:e.clientY};}}
      onLostPointerCapture={()=>{drag.current=null;}}>
      <b>{title}</b><button aria-label="Close form" type="button" onClick={close}>×</button></div>
    {children}
  </section>;
}

function enterApplies(e:KeyboardEvent<HTMLTextAreaElement>){
  if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){
    e.preventDefault();e.currentTarget.form?.requestSubmit();
  }
}
function OrientButtons({value,change}:{value:Orientation;change(o:Orientation):void}){
  return <div className="actions">
    <button type="button" onClick={()=>change(turn(value,'rotate'))}>Rotate</button>
    <button type="button" onClick={()=>change(turn(value,'flip-x'))}>Flip sideways</button>
    <button type="button" onClick={()=>change(turn(value,'flip-y'))}>Flip upside down</button>
    <output>{value.rot*90}°{value.flip?' · mirrored':''}</output>
  </div>;
}

/** Typing "res" should offer res.sym before every other cell that contains those letters. */
const rank=(ref:string,query:string)=>{const cell=ref.split('/').at(-1)!.replace(/\.sym$/,'').toLowerCase(),q=query.toLowerCase();return !q?0:cell===q?0:cell.startsWith(q)?1:2;};
export function InstanceForm({groups,lib,load,initial,apply}:{groups:SymbolGroup[];lib:Library;load(ref:string):Promise<void>;initial?:Placement;apply(p:Placement):void}){
  const [ref,setRef]=useState(initial?.symbol??'');
  const [library,setLibrary]=useState(''),[query,setQuery]=useState('');
  const [draft,setDraft]=useState(initial??emptyPlacement),[error,setError]=useState('');
  const choices=[...new Set(groups.filter(g=>!library||g.library===library).flatMap(g=>g.refs))].sort().filter(r=>r.toLowerCase().includes(query.toLowerCase()))
    .sort((a,b)=>rank(a,query)-rank(b,query));
  const chosen=ref||choices[0]||'';
  useEffect(()=>{
    let active=true;
    setError('');
    if(chosen)void load(chosen).catch(e=>{if(active)setError(String(e));});
    return()=>{active=false;};
  },[chosen,load]);
  const def=lib.get(chosen),properties={...def?.template,...(draft.symbol===chosen?draft.props:{})};
  const patch=(props:Record<string,string>)=>setDraft(p=>({...p,symbol:chosen,props:{...properties,...props}}));
  const choose=(value:string)=>{setRef(value);setDraft(p=>({...p,symbol:value,props:{},rot:0,flip:0}));};
  return <form onSubmit={e=>{e.preventDefault();if(def)apply({...draft,symbol:chosen,props:properties});}}>
    <label className="field">Library<select aria-label="Library" value={library} onChange={e=>{setLibrary(e.target.value);choose('');}}><option value="">All libraries</option>{groups.map(g=><option key={g.library}>{g.library}</option>)}</select></label>
    <label className="field">Search cells<input data-initial-focus aria-label="Search cells" value={query} onChange={e=>{setQuery(e.target.value);choose('');}}/></label>
    <div className="library"><div className="choices" aria-label="Cell">{choices.slice(0,300).map(r=><button type="button" key={r} aria-current={r===chosen} onClick={()=>choose(r)}>{r}</button>)}</div>
      <div><Preview refName={chosen} lib={lib} {...draft} props={properties}/><div className="hint">{chosen||'No matching cells'}</div></div></div>
    <label className="field">Instance name<input aria-label="Instance name" value={properties.name??''} onChange={e=>patch({name:e.target.value})}/></label>
    <div className="attribute-grid">{Object.entries(properties).filter(([k])=>k!=='name').map(([k,v])=>
      <label className="field" key={k}>{k}{v.includes('\n')||def?.type==='netlist_commands'&&k==='value'?
        <textarea aria-label={k} rows={3} value={v} onKeyDown={enterApplies} onChange={e=>patch({[k]:e.target.value})}/>:
        <input aria-label={k} value={v} onChange={e=>patch({[k]:e.target.value})}/>}</label>)}</div>
    <OrientButtons value={draft} change={o=>setDraft(p=>({...p,...o}))}/>
    <div className="actions arrayfields">{(['rows','columns'] as const).map(k=><label key={k}>{k}<input required type="number" min={1} max={30} value={draft[k]||''} onChange={e=>setDraft(p=>({...p,[k]:e.target.valueAsNumber||0}))}/></label>)}</div>
    {error&&<p role="alert">{error}</p>}<button className="btn primary" disabled={!def}>Place symbol</button>
  </form>;
}

const pinRefs={in:'devices/ipin.sym',out:'devices/opin.sym',inout:'devices/iopin.sym'};
export function PlacementForm({mode,initial,apply}:{mode:'pin'|'label'|'text';initial?:Placement;apply(p:Placement):void}){
  const [value,setValue]=useState(initial?.names?.join(' ')??initial?.text??'');
  const [dir,setDir]=useState<keyof typeof pinRefs>((initial?.props.dir as keyof typeof pinRefs)??'inout');
  const [orientation,setOrientation]=useState<Orientation>(initial??emptyPlacement);
  return <form onSubmit={e=>{e.preventDefault();if(!value.trim())return;apply({...emptyPlacement,...orientation,symbol:mode==='pin'?pinRefs[dir]:mode==='label'?'devices/lab_pin.sym':'',
    props:mode==='pin'?{dir}:{},...(mode==='text'?{text:value}:{names:value.trim().split(/\s+/)})});}}>
    {mode==='text'?<label className="field">Text<textarea data-initial-focus rows={3} aria-label="Note text" required value={value} onKeyDown={enterApplies} onChange={e=>setValue(e.target.value)}/></label>:
      <label className="field">Names (space separated)<input data-initial-focus required aria-label="Names" value={value} onChange={e=>setValue(e.target.value)}/></label>}
    {mode==='pin'&&<label className="field">Direction<select value={dir} onChange={e=>setDir(e.target.value as typeof dir)}><option value="in">Input</option><option value="out">Output</option><option value="inout">Bidirectional</option></select></label>}
    {mode!=='text'&&<OrientButtons value={orientation} change={setOrientation}/>}
    <button className="btn primary">Place {mode==='label'?'wire name':mode==='text'?'note':'pin'}</button>
  </form>;
}

export const recordLabel=(r:SchRecord)=>r.kind==='instance'?nameOf(r):r.kind==='text'?r.text:r.kind;
export function PropertiesForm({records,current,def,apply,previous,next}:{records:SchRecord[];current:SchRecord;def?:SymbolDef;apply(ids:string[],changes:Record<string,string|null>,text?:string):void;previous():void;next():void}){
  const source='props' in current?attrs(current.props):{};
  const [rows,setRows]=useState(()=>Object.entries({...def?.template,...source}));
  const [scope,setScope]=useState('current');
  const [text,setText]=useState(current.kind==='text'?current.text:'');
  const [error,setError]=useState('');
  function submit(){
    const keys=rows.map(([k])=>k.trim());
    if(keys.some(k=>!k||!/^\S+$/.test(k)||/[={}"]/u.test(k))||new Set(keys).size!==keys.length){setError('Property names must be unique and contain no spaces or delimiters.');return;}
    const initial={...def?.template,...source},changes:Record<string,string|null>=Object.create(null);
    const result=new Map(rows.map(([,v],i)=>[keys[i]!,v]));
    for(const k of Object.keys(initial))if(!result.has(k))changes[k]=null;
    for(const [k,v] of result)if(initial[k]!==v)changes[k]=v;
    apply(scope==='all'?records.map(r=>r.id):[current.id],changes,current.kind==='text'&&text!==current.text?text:undefined);
  }
  const valueChange=(index:number,k:string,v:string)=>setRows(r=>r.map((row,j)=>index===j?[k,v]:row));
  return <form onSubmit={e=>{e.preventDefault();submit();}}>
    <div className="actions"><button type="button" onClick={previous}>Previous</button><b>{recordLabel(current)}</b><button type="button" onClick={next}>Next</button></div>
    <label className="field">Apply to<select value={scope} onChange={e=>setScope(e.target.value)}><option value="current">Only current</option><option value="all">All selected</option></select></label>
    {current.kind==='text'&&<label className="field">Note text<textarea rows={3} onKeyDown={enterApplies} value={text} onChange={e=>setText(e.target.value)}/></label>}
    <table className="propertygrid"><thead><tr><th>Property</th><th>Value</th><th/></tr></thead><tbody>{rows.map(([k,v],i)=><tr key={i}>
      <td><input aria-label={'Property '+(i+1)} value={k} onChange={e=>setRows(r=>r.map((row,j)=>i===j?[e.target.value,v]:row))}/></td>
      <td>{v.includes('\n')||def?.type==='netlist_commands'&&k==='value'?
        <textarea aria-label={k||'Value'} data-initial-focus={k==='value'?'true':undefined} rows={3} value={v} onKeyDown={enterApplies} onChange={e=>valueChange(i,k,e.target.value)}/>:
        <input aria-label={k||'Value'} data-initial-focus={k==='value'?'true':undefined} value={v} onChange={e=>valueChange(i,k,e.target.value)}/>}</td>
      <td><button type="button" title={'Remove '+k} onClick={()=>setRows(r=>r.filter((_,j)=>i!==j))}>−</button></td></tr>)}</tbody></table>
    <div className="actions"><button type="button" onClick={()=>setRows(r=>[...r,['','']])}>Add property</button><button className="btn primary">Apply</button></div>
    {error&&<p role="alert">{error}</p>}
  </form>;
}

export function OptionsForm({value,apply,skin,setSkin}:{value:EditorOptions;apply(value:EditorOptions):void;skin:string;setSkin(s:string):void}){
  const [draft,setDraft]=useState(value);
  return <form onSubmit={e=>{e.preventDefault();apply(draft);}}>
    {(['grid','snap','gravity'] as const).map(k=><label key={k} className="field">{k==='gravity'?'Gravity (px)':k==='grid'?'Grid spacing':'Snap spacing'}<input type="number" min="0" max="1000" step="any" required value={draft[k]} onChange={e=>setDraft(p=>({...p,[k]:e.target.valueAsNumber}))}/></label>)}
    <label className="field">Scroll behaviour<select value={draft.wheel} onChange={e=>setDraft(p=>({...p,wheel:e.target.value}))}><option value="auto">Detect wheel / trackpad</option><option value="zoom">Zoom</option><option value="pan">Pan</option></select></label>
    {(['symbol','wire','pin','label','text'] as const).map(k=><label key={k} className="field">{k} colour<input type="color" value={draft[k]} onChange={e=>setDraft(p=>({...p,[k]:e.target.value}))}/></label>)}
    <div className="actions" aria-label="Appearance">{['c','b','a'].map(s=><button type="button" key={s} data-testid={'skin-'+s} aria-pressed={s===skin} onClick={()=>setSkin(s)}>{s==='c'?'Studio':s==='b'?'Classic':'Light canvas'}</button>)}</div>
    <button className="btn primary">Apply</button>
  </form>;
}

export type ManagedView={path:string;kind:string};
export function LibraryManager({views,open,create,copy}:{views:ManagedView[];open(p:string):void;create(library:string):void;copy(p:string):void}){
  const [library,setLibrary]=useState(''),[cell,setCell]=useState(''),[view,setView]=useState(''),[query,setQuery]=useState('');
  const name=(path:string)=>path.split('/').at(-1)!.replace(/\.(sch|sym)$/,'');
  const folder=(path:string)=>path.includes('/')?path.slice(0,path.lastIndexOf('/')):'.';
  const scopes=[...new Set(views.map(f=>folder(f.path)))].sort();
  const selected=library||scopes[0]||'.';
  const filtered=views.filter(v=>folder(v.path)===selected&&name(v.path).toLowerCase().includes(query.toLowerCase()));
  const cells=[...new Set(filtered.map(v=>name(v.path)))].sort();
  const current=cells.includes(cell)?cell:cells[0]??'';
  const choices=filtered.filter(v=>name(v.path)===current);
  const active=choices.find(v=>v.path===view)??choices[0];
  return <form onSubmit={e=>{e.preventDefault();if(active)open(active.path);}}>
    <input data-initial-focus className="search" aria-label="Filter cells" placeholder="Filter cells" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="manager">
      <div><b>Library</b>{scopes.map(l=><button type="button" key={l} aria-current={l===selected} onClick={()=>{setLibrary(l);setCell('');setView('');}}>{l==='.'?'Workspace':l}</button>)}</div>
      <div><b>Cell</b>{cells.map(n=><button type="button" key={n} aria-current={n===current} onClick={()=>{setCell(n);setView('');}}>{n}</button>)}</div>
      <div><b>View</b>{choices.map(v=><button type="button" key={v.path} aria-current={v===active} onClick={()=>setView(v.path)} onDoubleClick={()=>open(v.path)}>{v.kind==='sym'?'symbol':'schematic'}</button>)}</div>
    </div>
    <div className="actions"><button className="btn primary" disabled={!active}>Open</button><button type="button" onClick={()=>create(selected)}>New cell</button><button type="button" disabled={!active} onClick={()=>active&&copy(active.path)}>Copy cell</button></div>
  </form>;
}
