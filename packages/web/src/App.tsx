import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {connect,loadSymbol,writeSch,applyOps,type SchDocument,type SchRecord,type SymbolDef,type EditOp} from './coreAdapter';
import {attrs} from './attrs';
import {api,type Netlist} from './api';
import {blank,copyRecords,transformSelection,edit,instances,makeSymbol,nameOf,paste,type Library} from './model';
import {useFiles} from './files';
import {useSession} from './session';
import {Schematic,type CanvasHandle} from './Schematic';
import {ToolMenu} from './ToolMenu';
import {Assistant} from './Assistant';
import {symbolReference} from './coreAdapter';
import {devicePoints} from './probe';
import {Dialog,Preview,Splitter,opFields,usePreference} from './components';
import {commands,shortcut,type Command} from './commands';
import {inspectEnvironment} from './environment';
import {TestEnvironment} from './TestEnvironment';
import {Waveform} from './Waveform';
import {fmt,initialSignal} from './waves';
import type {Point} from './geometry';
import type {Mode} from './tools';
const EMPTY:SchDocument={records:[],trailing:''};
const NO_OPS:EditOp[]=[];
const LIB:Library=new Map();
const base=(path:string)=>path.split('/').pop()||path;
const cell=(path:string)=>base(path).replace(/\.(sch|sym)$/,'');
const toolModes:Partial<Record<Command,Mode>>={Select:'select',Wire:'wire',Move:'move',Markup:'pen',Line:'line',Box:'box',Arc:'arc',Pin:'pin',Text:'text'};
type Modal='commands'|'shortcuts'|'files'|'new'|'symbol'|'library'|'tools'|'';
declare global { interface Window {__ohmbench?:{getDoc():SchDocument|null;getSelection():string[];worldToScreen(x:number|Point,y?:number):Point}} }
export function App(){
  const [status,report]=useState('Ready'),[startupLogs,setStartupLogs]=useState<Record<string,string>>({}),file=useFiles(report),{path}=file,doc=file.file?.doc??EMPTY;
  const safely=(fn:()=>unknown)=>{try{Promise.resolve(fn()).catch(e=>report(e instanceof Error?e.message:String(e)));}catch(e){report(e instanceof Error?e.message:String(e));}};
  const service=useSession(report,(p,m)=>{const f=file.get(p);if(f&&f.mtime!==m)report(base(p)+' changed on disk. Save checks the disk version.');},remoteCommand);
  const ws=service.workspace,files=ws?.files.filter(f=>f.kind!=='other')??[],autostart=useRef(false);
  useEffect(()=>{if(ws&&!autostart.current){autostart.current=true;const requested=ws.initialFile??new URLSearchParams(location.search).get('file');const first=files.find(f=>f.path===requested)??files.find(f=>f.kind==='sch')??files[0];if(first)safely(()=>file.open(first.path));}},[ws]);
  const [skin,setSkin]=usePreference<string>('skin','a'),[lw,setLw]=usePreference('left-width',220 as number),[rw,setRw]=usePreference('right-width',400 as number),[dh,setDh]=usePreference('dock-height',240 as number);
  const requestedView=useRef('schematic');
  const [tab,setTab]=useState('schematic'),[right,setRight]=useState('Assistant'),[dock,setDock]=useState('Waveforms'),[menu,setMenu]=useState('');
  const [modal,setModal]=useState<Modal>(''),[search,setSearch]=useState(''),[selected,setSelected]=useState<string[]>([]),[net,setNet]=useState('');
  const [marks,setMarks]=useState<Point[][]>([]),[symbol,setSymbol]=useState(''),[refs,setRefs]=useState<string[]>([]),[preview,setPreview]=useState('');
  const [libCache,setLibCache]=useState<Record<string,Library>>({}),cache=useRef(new Map<string,Promise<void>>());
  const resolved=libCache[path]??LIB;
  const lib=useMemo(()=>{let expanded:Map<string,SymbolDef>|undefined;doc.records.forEach((r,i)=>{const embed=doc.records[i+1];if(r.kind==='instance'&&embed?.kind==='embedded'){expanded??=new Map(resolved);expanded.set('#embedded/'+r.id,loadSymbol(r.symbol,path,{records:embed.records,trailing:''}));}});return expanded??resolved;},[resolved,doc,path]);
  const canvas=useRef<CanvasHandle>(null),clipboard=useRef<SchRecord[]>([]),parents=useRef<string[]>([]);
  const [signals,setSignals]=useState<string[]>([]),[datasetIndex,setDatasetIndex]=useState(0),[old,setOld]=useState(false);
  const [accepted,setAccepted]=useState<{path:string;before:SchDocument;after:SchDocument;ops:EditOp[]}|null>(null);
  const [netlists,setNetlists]=useState<Record<string,{result:Netlist;doc:SchDocument}>>({}),[format,setFormat]=useState('spice');
  const [formKey,setFormKey]=useState(''),[formValue,setFormValue]=useState('');
  const [libError,setLibError]=useState(''),[modalError,setModalError]=useState('');
  const load=useCallback((ref:string,from:string)=>{
    const pending=cache.current;const key=JSON.stringify([from,ref]);const prior=cache.current.get(key);if(prior)return prior;
    const promise=api<{path:string;text:string}>('symbol?ref='+encodeURIComponent(ref)+'&from='+encodeURIComponent(from)).then(data=>{
      if(cache.current!==pending)return;
      const def=loadSymbol(ref,data.path,data.text);setLibCache(prev=>({...prev,[from]:new Map(prev[from]??[]).set(ref,def)}));
    }).catch(e=>{pending.delete(key);throw e;});cache.current.set(key,promise);return promise;
  },[]);
  const chat=service.chat(path),proposal=chat.proposal,[careful,setCareful]=usePreference<boolean>('assistant-careful',false),[review,setReview]=usePreference<boolean>('assistant-review',false);
  // Edits that are applied at once go on top of whatever was drawn while the assistant was answering.
  const stale=review&&!!proposal&&proposal.base!==doc;
  const ops=proposal?.ops??(accepted?.path===path&&accepted.after===doc?accepted.ops:NO_OPS);
  const before=proposal?doc:(ops.length?accepted?.before:undefined);
  const projected=useMemo(()=>{if(!proposal||stale)return {doc};try{return {doc:applyOps(doc,proposal.ops,r=>lib.get(r)??null,path)};}catch(e){return {doc,error:String(e)};}},[proposal,doc,lib,path,stale]);
  function acceptEdits(){if(proposal&&!stale&&!projected.error){file.commit(projected.doc);setAccepted({path,before:doc,after:projected.doc,ops:proposal.ops});chat.clear();setOld(false);
    const known=new Set(doc.records.map(r=>r.id)),added=instances(projected.doc).filter(r=>!known.has(r.id));
    requestAnimationFrame(()=>{const view=canvas.current,box=document.querySelector('[data-testid=schematic-canvas]')?.getBoundingClientRect();
      if(view&&box&&added.some(r=>{const p=view.worldToScreen(r);return p.x<box.left+20||p.x>box.right-20||p.y<box.top+20||p.y>box.bottom-20;}))view.fit();});}}
  useEffect(()=>{const turn=chat.finished;if(!turn||review&&turn.ops.length)return;
    if(turn.ops.length){if(stale||projected.error)return;acceptEdits();}else chat.clear();
    if(turn.simulate)startSimulation(projected.doc);
  },[chat.finished,review,stale,projected.error]);
  const visible=old&&before&&!stale?before:projected.doc;
  const refsKey=useMemo(()=>JSON.stringify([...new Set(instances(visible).filter(r=>!lib.has('#embedded/'+r.id)).map(symbolReference))]),[visible,lib]);
  useEffect(()=>{let active=true;setLibError('');const list=JSON.parse(refsKey) as string[];
    void Promise.allSettled(list.map(ref=>load(ref,path))).then(res=>{const missing=list.filter((_,i)=>res[i]?.status==='rejected');if(active&&missing.length)setLibError('Unresolved symbols: '+missing.join(', '));});return()=>{active=false;};
  },[path,refsKey,load,ws?.pdk]);
  const topology=useMemo(()=>{if(visible===EMPTY)return {};try{return {value:connect(visible,r=>lib.get(r)??null,path)};}catch(e){return {error:String(e)};}},[visible,lib,path]);
  const connectivity=topology.value,env=useMemo(()=>inspectEnvironment(doc),[doc]);
  const run=service.runs[service.runIds[path]??''],dataset=run?.datasets[datasetIndex],matchingRun=run?.doc===doc;
  const named=useMemo(()=>instances(doc),[doc]),selection=useMemo(()=>visible.records.filter(r=>selected.includes(r.id)),[visible,selected]);
  const focus=selection[0],device=focus?.kind==='instance'?focus:undefined;
  const properties=useMemo(()=>focus&&'props' in focus?attrs(focus.props):{},[focus]);
  const data=useMemo(()=>matchingRun&&run?.op?devicePoints(run.op.devices,named.map(nameOf)):undefined,[matchingRun,run?.op,named]);
  const deviceName=device?nameOf(device):'';
  const op=data?.[deviceName]??Object.entries(data??{}).find(([k])=>k.toLowerCase()===deviceName.toLowerCase())?.[1];
  useLayoutEffect(()=>{setSelected([]);setNet('');setMarks([]);setOld(false);setSignals([]);setDatasetIndex(0);setTab(requestedView.current);requestedView.current='schematic';},[path]);
  useEffect(()=>{setDatasetIndex(0);setSignals([]);},[run?.id]);
  useEffect(()=>{if(dataset)setDock('Waveforms');},[dataset]);
  useEffect(()=>{if(dataset){setSignals(old=>{const kept=old.filter(n=>dataset.variables.some(v=>v.name===n));const first=initialSignal(dataset);return kept.length?kept:first?[first]:[];});}},[dataset]);
  useEffect(()=>{window.__ohmbench={getDoc:()=>file.file?.doc??null,getSelection:()=>selected.slice(),worldToScreen:(x,y)=>canvas.current!.worldToScreen(typeof x==='number'?{x,y:y??0}:x)};return()=>{delete window.__ohmbench;};},[file.file,selected]);
  function commit(next:SchDocument){if(!path)return;if(proposal||old){report('Finish comparing or resolve the proposal before editing.');return;}file.commit(next);}
  function dialog(m:Modal){setSearch('');setModal(m);setMenu('');setModalError('');}
  function open(p:string){requestedView.current='schematic';parents.current=[];safely(()=>file.open(p));dialog('');}
  function child(symbol:string){const target=symbol.replace(/\.sym$/,'.sch'),local=path.split('/').slice(0,-1).concat(target).join('/');
    const exact=files.find(f=>f.path===local)??files.find(f=>f.path===target||f.path.endsWith('/'+target));
    if(exact)return exact.path;const candidates=files.filter(f=>base(f.path)===base(target));return candidates.length===1?candidates[0]!.path:undefined;}
  function descend(ref?:string){const target=ref&&child(ref);if(!target){report('No matching child schematic in this workspace.');return;}parents.current.push(path);safely(()=>file.open(target));}
  async function generate(){if(!path)return;setRight('Netlist');const result=await api<Netlist>('netlist','POST',{path,text:writeSch(doc),format});setNetlists(n=>({...n,[path]:{result,doc}}));}
  function plot(n:string){setNet(n);const variable=dataset?.variables.find(v=>[n,'v('+n+')'].some(k=>k.toLowerCase()===v.name.toLowerCase()));if(variable){setSignals(s=>[...new Set([...s,variable.name])]);setDock('Waveforms');}}
  async function insert(){if(!path)return;dialog('library');setRefs([]);setPreview('');try{const groups=await api<{library:string;refs:string[]}[]>('symbols');const list=[...new Set(groups.flatMap(g=>g.refs))].sort();setRefs(list);setPreview(list[0]??'');}catch(e){setModalError(String(e));}}
  useEffect(()=>{if(modal==='library'&&preview)safely(()=>load(preview,path));},[modal,preview,path,load]);
  const options=refs.filter(r=>r.toLowerCase().includes(search.toLowerCase())).slice(0,250);
  function startSimulation(doc:SchDocument){if(!service.connected){report('Connect to the local server to simulate.');return;}if(run&&!run.done)return;setDock('Run log');setStartupLogs(old=>({...old,[path]:''}));
    safely(async()=>{try{await service.simulate(path,doc);}catch(e){setStartupLogs(old=>({...old,[path]:String(e)}));report(String(e));
      const result=await api<Netlist>('netlist','POST',{path,text:writeSch(doc),format:'spice'});setNetlists(n=>({...n,[path]:{result,doc}}));}});}
  function runCommand(c:Command){
    setMenu('');setModal('');
    const mode=toolModes[c];if(mode){canvas.current?.choose(mode);return;}
    if(c==='Command palette'){dialog('commands');return;}if(c==='Shortcuts'){dialog('shortcuts');return;}
    if((c==='Create symbol from pins'&&path.endsWith('.sym'))){report('Open a schematic to generate its symbol.');return;}
    if(c==='New schematic'){dialog('new');return;}if(c==='Open file'){dialog('files');return;}if(c==='Tools'){dialog('tools');return;}
    if(c==='Assistant'||c==='Properties'){setRight(c);return;}if(c==='Waveforms'||c==='Run log'){setDock(c);return;}
    if(!path){report('Open or create a schematic first.');return;}
    if(c==='Test environment'){setTab('test');return;}if(c==='Insert symbol'){void insert();return;}
    if(c==='Save'){safely(async()=>{await file.save();await service.refreshWorkspace();});return;}
    if(c==='Close file'){file.close(path);return;}if(c==='Create symbol from pins'){dialog('symbol');setSearch(path.replace(/\.sch$/,'.sym'));return;}
    if(c==='Compare old / new'){if(ops.length)setOld(v=>!v);return;}
    if(c==='Fit schematic'){canvas.current?.fit();return;}if(c==='Descend'){descend(device?.symbol);return;}
    if(c==='Return to parent'){const parent=parents.current.pop();if(parent)safely(()=>file.open(parent));return;}
    if(c==='Generate netlist'){safely(generate);return;}
    if(c==='Simulate'){startSimulation(doc);return;}
    if(c==='Stop simulation'){if(run&&!run.done)safely(()=>service.stopRun(run.id));return;}
    if(c==='Copy'){clipboard.current=copyRecords(doc,selected);report('Copied '+selection.length+' records');return;}
    if(proposal||old){report('Resolve the schematic comparison before editing.');return;}
    if(c==='Undo'||c==='Redo'){file.history(c==='Redo');return;}
    if(c==='Delete'&&selected.length){commit(edit(doc,[{op:'delete',ids:selected}],lib,path));setSelected([]);return;}
    if(c==='Paste'||c==='Duplicate'){const source=c==='Paste'?clipboard.current:copyRecords(doc,selected);if(source.length){const result=paste(doc,source);commit(result.doc);setSelected(result.ids);}return;}
    if(c==='Rotate'||c==='Flip')commit(transformSelection(doc,selected,c));
  }
  useEffect(()=>{const handle=(e:KeyboardEvent)=>{const t=e.target as HTMLElement;if(t.closest('input,textarea,select,dialog,[contenteditable=true]')||document.querySelector('dialog[open]'))return;const c=shortcut(e);if(c){e.preventDefault();safely(()=>runCommand(c));}};window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle);});
  function changeProp(key:string,value:string){if(!device||!key)return;commit(edit(doc,[{op:'set_prop',instance:nameOf(device),key,value}],lib,path));}
  async function remoteCommand([verb,subject,instance,key,value]:string[]):Promise<string>{
    if(verb==='load'&&subject){
      const target=ws&&subject.startsWith(ws.root+'/')?subject.slice(ws.root.length+1):subject;
      await file.open(target);return target;
    }
    if(!file.file)throw Error('No open file');
    if(verb==='get'&&subject==='current_name')return path;
    if(verb==='zoom_full'){canvas.current?.fit();return path;}
    if(verb==='save'){await file.save();if(file.get(path)?.saved!==doc)throw Error('File was not saved');return path;}
    if(verb==='simulate')return await service.simulate(path,doc)??'';
    if(verb==='netlist'){const result=await api<Netlist>('netlist','POST',{path,text:writeSch(doc),format:'spice'});setNetlists(n=>({...n,[path]:{result,doc}}));return result.file;}
    const r=named.find(r=>nameOf(r)===instance||r.id===instance);
    if(subject!=='instance'||!r)throw Error('Unknown instance');
    if(verb==='select'){setSelected([r.id]);return nameOf(r);}
    if(verb==='getprop'&&key)return attrs(r.props)[key]??'';
    if(verb==='setprop'&&key&&value!==undefined){
      if(proposal||old)throw Error('Finish the active comparison before editing');
      file.commit(edit(doc,[{op:'set_prop',instance:r.id,key,value}],lib,path));return value;
    }
    throw Error('Unsupported command');
  }
  const sections=(title:string,content:React.ReactNode)=><section className="tree"><h2>{title}</h2>{content}</section>;
  const tabButton=(v:string,on:boolean,fn:()=>void,test?:string)=><button key={v} role="tab" aria-selected={on} onClick={fn} data-testid={test}>{v}</button>;
  const launch=(c:Command)=>safely(()=>runCommand(c));
  const errors=netlists[path]?.doc===doc?netlists[path]?.result.diagnostics??[]:connectivity?.diagnostics??[];
  const activeRun=!!run&&!run.done;
  function createFile(e:React.FormEvent){e.preventDefault();const sym=modal==='symbol',ext=sym?'.sym':'.sch';let key=search.trim();if(!key)return;
    if(!key.endsWith(ext))key+=ext;if(key.startsWith('/')||key.split('/').some(s=>!s||s==='.'||s==='..')||files.some(f=>f.path===key)){setModalError('Choose an unused workspace-relative file name.');return;}
    try{file.create(key,sym?makeSymbol(doc,lib):blank());parents.current=[];dialog('');}catch(e){setModalError(String(e));}}
  const fileRows=(filter:string)=>files.filter(f=>f.path.toLowerCase().includes(filter.toLowerCase())).map(f=><button key={f.path} aria-current={f.path===path} onClick={()=>open(f.path)} title={f.path}>{cell(f.path)} <span className="v">{f.kind}</span>{file.get(f.path)?.doc!==file.get(f.path)?.saved&&<span className="dot"/>}</button>);
  return <main className="app" data-skin={skin==='b'?'b':'a'} data-testid="workbench">
  <div className="wintitle">Ω &nbsp; {path?base(path)+' — ':''}ohmbench</div>
  <div className="menubar">{['File','Edit','View','Create','Simulation','Window','Help'].map(m=><div className="menuitem" key={m}><button aria-expanded={menu===m} onClick={()=>setMenu(menu===m?'':m)}>{m}</button>{menu===m&&<div className="menulist">{commands.filter(c=>c[2]===m).map(c=><button key={c[0]} onClick={()=>launch(c[0])}>{c[0]}<kbd>{c[1]}</kbd></button>)}</div>}</div>)}</div>
  <header className="hdr"><b className="brand" aria-label="ohmbench">Ω</b><nav className="crumb" aria-label="Breadcrumb"><span className="dim">{ws?base(ws.root):'Workspace'}</span><span className="sep">/</span><b>{path?cell(path):'ohmbench'}</b><span className="sep">/</span><span className="dim">{tab==='test'?'analog test':path.endsWith('.sym')?'symbol':'schematic'}</span></nav>
  {ops.length>0&&<span className="hpill">{proposal?'Proposed changes':'Applied changes'}</span>}<div className="spacer"/><div className="skin" aria-label="Appearance">{['a','b'].map(s=><button key={s} data-testid={'skin-'+s} aria-pressed={s===skin} onClick={()=>setSkin(s)}>{s==='a'?'A · modern':'B · 2000s'}</button>)}</div>
  {ws?.pdks?.length?<select aria-label="Process design kit" value={ws.pdk??''} onChange={e=>{const pdk=e.target.value;safely(async()=>{
    await api('workspace/pdk','POST',{pdk});cache.current=new Map();setLibCache({});setNetlists({});service.resetPdk();await service.refreshWorkspace();
  });}}><option value="" disabled>Select PDK</option>{ws.pdks.map(name=><option key={name}>{name}</option>)}</select>:<span className="pdk">{ws?.pdk||'PDK —'}</span>}<button className="hbtn" data-testid="command-palette" onClick={()=>dialog('commands')}>Commands <kbd>⌘/Ctrl K</kbd></button><button className="hbtn" onClick={()=>dialog('tools')}>Tools</button>
  <button className="hbtn primary" data-testid="simulate" disabled={!path||!service.connected||service.starting||path.endsWith('.sym')} onClick={()=>launch(activeRun?'Stop simulation':'Simulate')}>{activeRun?'Stop':service.starting?'Starting…':'Simulate'}</button></header>
  <div className="main" style={{gridTemplateColumns:'clamp(145px,'+lw+'px,21vw) 4px minmax(0,1fr) 4px clamp(250px,'+rw+'px,29vw)'}}>
  <aside className="pane left" aria-label="Design">
  {sections('Files',<>{fileRows('')}{!files.length&&<p className="hint sidehint">{ws?'No schematic files':'Workspace unavailable'}</p>}<button className="sideact" data-testid="new-file" onClick={()=>dialog('new')}>＋ New schematic</button></>)}
  {sections('Hierarchy',<>{path&&<button aria-current="true" onClick={()=>setTab('schematic')}>▾ {cell(path)}</button>}{named.filter(r=>child(r.symbol)).map(r=><button key={r.id} className="ind" onClick={()=>descend(r.symbol)}>↳ {nameOf(r)} <span className="v">{cell(r.symbol)}</span></button>)}{!!parents.current.length&&<button onClick={()=>launch('Return to parent')}>↑ Parent</button>}</>)}
  {sections('Testbenches',<>{files.filter(f=>f.kind==='sch'&&/(?:^|[/_.-])(?:tb|testbench)(?:[/_.-]|$)/i.test(f.path)).map(f=><button key={f.path} onClick={()=>safely(async()=>{requestedView.current='test';await file.open(f.path);setTab('test');})}>{cell(f.path)}</button>)}{path&&<button onClick={()=>setTab('test')}>Analog test <span className="v">{cell(path)}</span></button>}</>)}
  <section><h2>Design variables</h2>{env.vars.length?env.vars.map((v,i)=><div className="kv" key={i}><span>{v.name}</span>{v.value}</div>):<p className="hint sidehint">No parameters</p>}</section>
  <section className="outs"><h2>Outputs / measures</h2>{[...new Set([...env.outputs.map(o=>o.name),...Object.keys(run?.measures??{})])].map(n=><button key={n} onClick={()=>setTab('test')}><span className="n">{n}</span><span className="v">{fmt(matchingRun?run?.measures[n]:undefined)}</span></button>)}{!env.outputs.length&&!Object.keys(run?.measures??{}).length&&<p className="hint sidehint">No measures</p>}</section></aside>
  <Splitter label="Resize design pane" onDelta={d=>setLw(x=>Math.max(145,Math.min(innerWidth*.21,x+d)))}/>
  <section className="pane center"><div className="tabs" role="tablist" aria-label="Open views">{file.files.map(f=>tabButton(cell(f.path)+' · '+(f.path.endsWith('.sym')?'symbol':'schematic')+(f.doc!==f.saved?' •':''),f.path===path&&tab==='schematic',()=>{safely(()=>file.open(f.path));setTab('schematic');},'file-tab'))}{tabButton('Analog test',tab==='test',()=>setTab('test'),'test-environment-tab')}{path&&<button className="tabclose" aria-label={'Close '+base(path)} title="Close current file" onClick={()=>file.close(path)}>×</button>}</div>
  <div className="vhead"><span className="t">{tab==='test'?'Analog test':path.endsWith('.sym')?'Symbol':'Schematic'}</span><span className="meta">{path||'No open file'}</span><div className="spacer"/><button className="btn" onClick={()=>launch('Fit schematic')} title="Fit schematic (F)">Fit</button><button className="btn" disabled={!ops.length} aria-pressed={old} data-testid="compare" onClick={()=>setOld(v=>!v)}>Compare{ops.length?(old?' · Old':' · New'):''} <kbd>B</kbd></button><button className="btn" data-testid="save" disabled={!path||file.file?.doc===file.file?.saved} onClick={()=>launch('Save')}>Save</button></div>
  <div className={'editorzone '+(tab==='test'?'testview':'')}><Schematic ref={canvas} doc={visible} lib={lib} path={path} skin={skin} selection={selected} select={setSelected} commit={commit} error={report} insert={()=>safely(insert)} symbol={symbol} connectivity={connectivity} net={net} pickNet={plot} changes={stale?NO_OPS:ops} before={before} proposed={!old} op={data??{}} nodes={matchingRun?run?.op?.nodes:undefined} marks={marks} mark={stroke=>setMarks(s=>[...s,stroke])} properties={()=>setRight('Properties')}/>
  {!path&&<div className="start"><b>Open a schematic</b><div className="actions"><button className="btn" onClick={()=>dialog('files')}>Browse files</button><button className="btn primary" onClick={()=>dialog('new')}>New schematic</button></div></div>}
  {path.endsWith('.sym')&&<div className="symboltools">{(['Line','Box','Arc','Pin','Text'] as const).map(c=><button className="btn" key={c} onClick={()=>launch(c)}>{c}</button>)}</div>}
  {device&&tab!=='test'&&<div className="insp"><div className="id"><b>{deviceName}</b><span>{cell(device.symbol)}</span></div><div className="grid">{opFields(op,device?.symbol).map(v=><div key={v.key}><i>{v.key}</i>{v.text}</div>)}</div></div>}
  </div>
  {tab==='test'&&path&&<TestEnvironment doc={doc} lib={lib} path={path} commit={commit} measures={matchingRun?run?.measures??{}:{}} error={report}/>}
  <Splitter label="Resize waveform dock" vertical onDelta={d=>setDh(x=>Math.max(92,Math.min(innerHeight*.45,x-d)))}/>
  <section className="dock" style={{flexBasis:'min('+dh+'px,32vh)'}}><div className="rtabs" role="tablist" aria-label="Simulation results">{['Waveforms','Run log','Tool log'].map(v=>tabButton(v,dock===v,()=>setDock(v)))}<div className="spacer"/>{!!run?.datasets.length&&<select aria-label="Waveform dataset" value={datasetIndex} onChange={e=>setDatasetIndex(Number(e.target.value))}>{run.datasets.map((d,i)=><option value={i} key={i}>{d.plot}</option>)}</select>}</div>
  {(startupLogs[path]||run?.exitCode)?<div className="simerror" role="alert">Simulation failed · {startupLogs[path]||run?.error||'Exit '+run?.exitCode}</div>:run?.warning?<div className="simerror simwarn" role="status">Finished with a problem · {run.warning}</div>:null}
  {dock==='Waveforms'?<Waveform data={dataset} names={signals} setNames={setSignals} skin={skin}/>:dock==='Tool log'?<><select aria-label="Tool job" value={service.jobId} onChange={e=>service.setJobId(e.target.value)}>{Object.keys(service.jobs).map(j=><option key={j}>{j}</option>)}</select><pre className="log">{service.jobs[service.jobId]?.join('\n')||'No tool output'}</pre></>:<div className="log" role="log">{startupLogs[path]&&<p>{startupLogs[path]}</p>}{errors.map((d,i)=><button key={'diagnostic'+i} onClick={()=>{setSelected(d.recordIds);setRight('Properties');}}>{d.message}</button>)}{run?.lines.length?run.lines.map((line,i)=>{const r=named.find(r=>line.toLowerCase().split(/[^\w.]+/).includes(nameOf(r).toLowerCase()));return r?<button key={i} onClick={()=>{setSelected([r.id]);setRight('Properties');}}>{line}</button>:<div key={i}>{line}</div>;}):'No simulation output'}</div>}</section></section>
  <Splitter label="Resize inspector pane" onDelta={d=>setRw(x=>Math.max(250,Math.min(innerWidth*.29,x-d)))}/>
  <aside className="pane right"><div className="rtabs" role="tablist" aria-label="Inspector">{['Assistant','Properties','Netlist'].map(v=>tabButton(v,right===v,()=>setRight(v),v.toLowerCase()+'-tab'))}</div>
  {right==='Assistant'?<Assistant account={service.account} messages={chat.messages} pending={chat.pending} connected={service.connected} path={path} mentions={[...new Set([...named.map(nameOf),...(connectivity?.nets.map(n=>n.name)??[])])]} selected={selection.map(r=>r.kind==='instance'?nameOf(r):r.id)} marks={marks.length} clearMarks={()=>setMarks([])} auth={service.auth} refresh={()=>safely(service.refreshAccount)} login={method=>safely(()=>service.login(method))} send={text=>safely(()=>/^(undo|geri al)[.!]?$/i.test(text)?file.history(false):service.send(path,doc,text,[...selected,...marks.map(stroke=>'markup:'+JSON.stringify(stroke))],run?.id,careful,r=>lib.get(r)??null))} stop={()=>safely(service.stopChat)} changes={chat.finished&&(review||stale||projected.error)?chat.finished.ops.length:0} stale={stale||!!projected.error} careful={careful} setCareful={setCareful} review={review} setReview={setReview} accept={()=>{const simulate=chat.finished?.simulate;acceptEdits();if(simulate)startSimulation(projected.doc);}} discard={()=>{chat.clear();setOld(false);}}/>:
  right==='Properties'?<div className="inspectbody"><label className="field">Device<select aria-label="Inspect device" value={device?.id??''} onChange={e=>setSelected(e.target.value?[e.target.value]:[])}><option value="">Select a device</option>{named.map(r=><option key={r.id} value={r.id}>{nameOf(r)}</option>)}</select></label>{focus?<><h3>{device?deviceName:focus.kind}</h3><div className="hint mono">{device?.symbol??focus.id}</div><h4>Attributes</h4>{Object.entries(properties).map(([k,v])=><label className="field" key={focus.id+k+v}><span>{k}</span><textarea aria-label={k} rows={v.includes('\n')?4:1} defaultValue={v} readOnly={!device} onBlur={e=>{if(v!==e.target.value)safely(()=>changeProp(k,e.target.value));}}/></label>)}
  {device&&<form className="fieldadd" onSubmit={e=>{e.preventDefault();if(/^[\w:]+$/.test(formKey)){safely(()=>changeProp(formKey,formValue));setFormKey('');setFormValue('');}}}><input aria-label="Attribute name" placeholder="Attribute" required value={formKey} onChange={e=>setFormKey(e.target.value)}/><input aria-label="Attribute value" placeholder="Value" value={formValue} onChange={e=>setFormValue(e.target.value)}/><button className="btn">Add</button></form>}
  {device&&<><h4>Operating point</h4>{opFields(op,device?.symbol).map(f=><div className="kv" key={f.key}><span>{f.key}</span>{f.text}</div>)}</>}</>:<p>Select a device, wire, or drawing on the schematic.</p>}
  {connectivity?.nets.length? <><h4>Nets</h4><select aria-label="Highlight net" value={net} onChange={e=>plot(e.target.value)}><option value="">Select a net</option>{connectivity.nets.map(n=><option key={n.name}>{n.name}</option>)}</select></>:null}</div>:
  <div className="inspectbody"><div className="actions"><select aria-label="Netlist format" value={format} onChange={e=>setFormat(e.target.value)}>{['spice','spectre','verilog','vhdl','tedax'].map(n=><option key={n}>{n}</option>)}</select><button className="btn" disabled={!path} onClick={()=>safely(generate)}>Generate</button></div>{errors.map((err,i)=><button className="diagnostic" key={i} onClick={()=>setSelected(err.recordIds)}>{err.severity} · {err.message}</button>)}<pre className="netlist">{netlists[path]?.doc===doc?netlists[path]?.result.text:'Generate a netlist for the current document.'}</pre></div>}</aside></div>
  <footer className="status"><span className="w">{service.connected?'Connected':'Offline'}</span><span className="statusmsg" role="status" title={status}>{projected.error||libError||topology.error||status}</span><div className="spacer"/><span>{errors.length>0&&<button onClick={()=>setRight('Netlist')}>{errors.length} diagnostics</button>} {named.length} instances</span><span>{selected.length} selected</span><span>Grid 10</span><button onClick={()=>dialog('shortcuts')}>Shortcuts ?</button></footer>
  {modal&&<Dialog title={{commands:'Command palette',shortcuts:'Keyboard shortcuts',files:'Open file',new:'New schematic',symbol:'Create symbol from schematic pins',library:'Insert symbol',tools:'External tools'}[modal]} close={()=>dialog('')}>
  {['commands','files','library'].includes(modal)&&<input className="search" autoFocus value={search} aria-label="Search" placeholder="Search…" onChange={e=>{setSearch(e.target.value);if(modal==='library')setPreview(refs.find(r=>r.toLowerCase().includes(e.target.value.toLowerCase()))??'');}}/>}
  {modal==='commands'&&<div className="choices">{commands.filter(c=>c[0].toLowerCase().includes(search.toLowerCase())).map(c=><button onClick={()=>launch(c[0])} key={c[0]}>{c[0]}<kbd>{c[1]}</kbd></button>)}</div>}
  {modal==='shortcuts'&&<div className="choices">{commands.filter(c=>c[1]).map(c=><div key={c[0]}>{c[0]}<kbd>{c[1]}</kbd></div>)}<div>Pan<kbd>Scroll / Space + drag</kbd></div><div>Zoom at cursor<kbd>Pinch / Ctrl + wheel</kbd></div><div>Wire elbow<kbd>Tab</kbd></div><div>Move schematic cursor<kbd>Arrows · Shift for 100</kbd></div><div>Select or place at cursor<kbd>Enter</kbd></div><div>Move waveform cursor<kbd>Left / Right</kbd></div></div>}
  {modal==='files'&&<div className="choices">{fileRows(search)}{!files.length&&<p>No workspace files available.</p>}</div>}
  {(modal==='new'||modal==='symbol')&&<form onSubmit={createFile}><label>Workspace file name<input autoFocus required className="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder={modal==='new'?'cell.sch':'cell.sym'}/></label><button className="btn primary">Create</button></form>}
  {modal==='library'&&<><div className="library"><div className="choices">{options.map(r=><button aria-current={preview===r} key={r} onClick={()=>setPreview(r)}>{r}</button>)}</div><div><Preview refName={preview} lib={lib}/><div className="hint">{preview}</div></div></div><button className="btn primary" disabled={!lib.has(preview)} onClick={()=>{setSymbol(preview);dialog('');canvas.current?.choose('place');}}>Place symbol</button></>}
  {modal==='tools'&&<ToolMenu tools={service.tools} workspace={ws} path={path} runId={run?.id} hasWave={!!run?.datasets.length} connected={service.connected} launch={async(id,action,input,extracted,setup)=>{
    const wave=(id==='gaw'||id==='gtkwave')&&run?.datasets.length&&input===path;
    let target=wave?undefined:input;
    if((id==='ngspice'||id==='xyce')&&input.endsWith('.sch')){
      const current=file.get(input);
      const result=await api<Netlist>('netlist','POST',{path:input,format:'spice',text:current?writeSch(current.doc):undefined});
      const errors=result.diagnostics.filter(d=>d.severity==='error');if(errors.length)throw Error(errors.map(d=>d.message).join('\n'));target=result.file;
    }
    await service.tool(id,action,target,wave?run?.id:undefined,extracted,setup);dialog('');setDock('Tool log');
  }}/>}
  {modalError&&<p role="alert">{modalError}</p>}</Dialog>}
  {file.conflict&&<Dialog title="File changed on disk" close={()=>file.setConflict(null)}><p>{file.conflict.path} {file.conflict.disk?'has a different disk version. Reload it or replace that version with your open schematic.':'was removed from disk. You can recreate it from your open schematic.'}</p><div className="actions"><button className="btn" onClick={()=>file.setConflict(null)}>Keep editing</button>{file.conflict.disk&&<button className="btn" onClick={()=>safely(()=>file.resolve('reload'))}>Reload disk version</button>}<button className="btn" onClick={()=>safely(()=>file.resolve('overwrite'))}>{file.conflict.disk?'Overwrite':'Recreate file'}</button></div></Dialog>}
  </main>;
}
