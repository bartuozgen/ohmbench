import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {connect,loadSymbol,writeSch,parseSch,applyOps,type SchDocument,type SchRecord,type SymbolDef,type EditOp} from './coreAdapter';
import {attrs,property} from './attrs';
import {api,type Netlist} from './api';
import {blank,definition,edit,instances,makeSymbol,nameOf,type Library} from './model';
import {useFiles} from './files';
import {useSession} from './session';
import {Schematic,type CanvasHandle,type CanvasStatus,type EditorOptions} from './Schematic';
import {ToolMenu} from './ToolMenu';
import {Assistant} from './Assistant';
import {symbolReference} from './coreAdapter';
import {devicePoints} from './probe';
import {Dialog,Splitter,opFields,usePreference} from './components';
import {commands,shortcut,type Command} from './commands';
import {inspectEnvironment} from './environment';
import {TestEnvironment} from './TestEnvironment';
import {Waveform} from './Waveform';
import {fmt,initialSignal} from './waves';
import type {Point} from './geometry';
import type {Mode,Placement,Target} from './tools';
import {Floating,InstanceForm,isForm,LibraryManager,OptionsForm,PlacementForm,PropertiesForm,recordLabel,type SymbolGroup} from './EditorForms';
import {Toolbar} from './Toolbar';
const EMPTY:SchDocument={records:[],trailing:''};
const NO_OPS:EditOp[]=[];
const EMPTY_OP:Record<string,Record<string,number>>={};
const LIB:Library=new Map();
const base=(path:string)=>path.split('/').pop()||path;
const cell=(path:string)=>base(path).replace(/\.(sch|sym)$/,'');
const toolModes:Partial<Record<Command,Mode>>={Wire:'wire','Wide wire':'bus',Stretch:'stretch',Move:'move',Copy:'copy',Paste:'paste',
  Rotate:'rotate','Flip sideways':'flip-x','Flip upside down':'flip-y',Properties:'properties',Delete:'delete',Descend:'descend',
  'Zoom to box':'zoom',Markup:'pen',Line:'line',Box:'box',Arc:'arc'};
const panKeys:Partial<Record<Command,Point>>={'Pan left':{x:36,y:0},'Pan right':{x:-36,y:0},'Pan up':{x:0,y:36},'Pan down':{x:0,y:-36}};
const colours=['#f2d45b','#ff63bc','#a681ff','#fc8b42','#d0f76b','#f1e5fc'];
const defaults:EditorOptions={grid:10,snap:10,gravity:8,wheel:'auto',symbol:'#68e77d',wire:'#50cdec',pin:'#ff6565',label:'#f5cf68',text:'#d8e0de'};
const formTitles={new:'New schematic',copyfile:'Copy cell',symbol:'Create symbol from schematic pins',files:'Open file',instance:'Create Instance',pin:'Create Pin',label:'Create Wire Name',note:'Create Note',properties:'Edit Object Properties',manager:'Library Manager',options:'Editor Options',active:'Command Options'};
type Modal='commands'|'shortcuts'|'tools'|keyof typeof formTitles|'';
declare global { interface Window {__ohmbench?:{getDoc():SchDocument|null;getSelection():string[];worldToScreen(x:number|Point,y?:number):Point}} }
export function App(){
  const [status,report]=useState('Ready'),[startupLogs,setStartupLogs]=useState<Record<string,string>>({}),file=useFiles(report),{path}=file,doc=file.file?.doc??EMPTY;
  const safely=(fn:()=>unknown)=>{try{Promise.resolve(fn()).catch(e=>report(e instanceof Error?e.message:String(e)));}catch(e){report(e instanceof Error?e.message:String(e));}};
  const service=useSession(report,(p,m)=>{const f=file.get(p);if(f&&f.mtime!==m)report(base(p)+' changed on disk. Save checks the disk version.');},remoteCommand);
  const ws=service.workspace,files=ws?.files.filter(f=>f.kind!=='other')??[],autostart=useRef(false);
  useEffect(()=>{if(ws&&!autostart.current){autostart.current=true;const requested=ws.initialFile??new URLSearchParams(location.search).get('file');const first=files.find(f=>f.path===requested)??files.find(f=>f.kind==='sch')??files[0];if(first)safely(()=>file.open(first.path));}},[ws]);
  const [skin,setSkin]=usePreference<string>('cad-skin','c'),[lw,setLw]=usePreference('left-width',210 as number),[rw,setRw]=usePreference('right-width',340 as number),[dh,setDh]=usePreference('dock-height',240 as number);
  const requestedView=useRef('schematic');
  const [tab,setTab]=useState('schematic'),[right,setRight]=useState('Assistant'),[dock,setDock]=useState('Waveforms'),[menu,setMenu]=useState('');
  const [modal,setModal]=useState<Modal>(''),[search,setSearch]=useState(''),[selected,setSelected]=useState<string[]>([]),[net,setNet]=useState('');
  const [marks,setMarks]=useState<Point[][]>([]),[groups,setGroups]=useState<SymbolGroup[]>([]);
  const [canvasStatus,setCanvasStatus]=useState<CanvasStatus>({mode:'select',prompt:'Select an object or start a command',mouse:''});
  const [context,setContext]=useState<Target>(),[highlights,setHighlights]=useState<Record<string,string>>({});
  const colourIndex=useRef(0),lastInstance=useRef<Placement|undefined>(undefined),lastView=useRef<Command|undefined>(undefined),copySource=useRef('');
  const formIntent=useRef(0);
  const [formPlacement,setFormPlacement]=useState<Placement>(),[propertyFocus,setPropertyFocus]=useState('');
  const [rightClosed,setRightClosed]=usePreference<number>('assistant-closed',0),[leftClosed,setLeftClosed]=usePreference<number>('navigator-closed',0),[dockClosed,setDockClosed]=usePreference<number>('results-closed',1);
  const [propertyClosed,setPropertyClosed]=usePreference<number>('property-closed',0);
  const [propertyHeight,setPropertyHeight]=usePreference<number>('property-height',230);
  const [optionString,setOptions]=usePreference('editor-options',JSON.stringify(defaults));
  const editorOptions=useMemo(()=>{try{return {...defaults,...JSON.parse(optionString)} as EditorOptions;}catch{return defaults;}},[optionString]);
  const [checked,setChecked]=useState<SchDocument>();
  const [clipboard,setClipboard]=useState<SchRecord[]>([]);
  const [libCache,setLibCache]=useState<Record<string,Library>>({}),cache=useRef(new Map<string,Promise<void>>());
  const resolved=libCache[path]??LIB;
  const lib=useMemo(()=>{let expanded:Map<string,SymbolDef>|undefined;doc.records.forEach((r,i)=>{const embed=doc.records[i+1];if(r.kind==='instance'&&embed?.kind==='embedded'){expanded??=new Map(resolved);expanded.set('#embedded/'+r.id,loadSymbol(r.symbol,path,{records:embed.records,trailing:''}));}});return expanded??resolved;},[resolved,doc,path]);
  const canvas=useRef<CanvasHandle>(null),parents=useRef<string[]>([]);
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
  const named=useMemo(()=>instances(doc),[doc]),selection=useMemo(()=>selected.flatMap(id=>{const r=visible.records.find(r=>r.id===id);return r?[r]:[];}),[visible,selected]);
  const selectionIds=useMemo(()=>selection.map(r=>r.id),[selection]);
  const focus=selection.find(r=>r.id===propertyFocus)??selection[0],device=focus?.kind==='instance'?focus:undefined;
  const properties=useMemo(()=>focus&&'props' in focus?attrs(focus.props):{},[focus]);
  const data=useMemo(()=>matchingRun&&run?.op?devicePoints(run.op.devices,named.map(nameOf)):undefined,[matchingRun,run?.op,named]);
  const deviceName=device?nameOf(device):'';
  const op=data?.[deviceName]??Object.entries(data??{}).find(([k])=>k.toLowerCase()===deviceName.toLowerCase())?.[1];
  useLayoutEffect(()=>{setSelected([]);setPropertyFocus('');setNet('');setHighlights({});setContext(undefined);lastView.current=undefined;setMarks([]);setOld(false);setSignals([]);setDatasetIndex(0);setTab(requestedView.current);requestedView.current='schematic';},[path]);
  useEffect(()=>{setDatasetIndex(0);setSignals([]);},[run?.id]);
  useEffect(()=>{if(dataset){setDock('Waveforms');setDockClosed(0);}},[dataset]);
  useEffect(()=>{if(dataset){setSignals(old=>{const kept=old.filter(n=>dataset.variables.some(v=>v.name===n));const first=initialSignal(dataset);return kept.length?kept:first?[first]:[];});}},[dataset]);
  useEffect(()=>{window.__ohmbench={getDoc:()=>file.file?.doc??null,getSelection:()=>selected.slice(),worldToScreen:(x,y)=>canvas.current!.worldToScreen(typeof x==='number'?{x,y:y??0}:x)};return()=>{delete window.__ohmbench;};},[file.file,selected]);
  function commit(next:SchDocument){
    if(!path||next===doc)return false;
    if(proposal||old){report('Finish comparing or resolve the proposal before editing.');return false;}
    file.commit(next);
    setSelected(ids=>ids.filter(id=>next.records.some(r=>r.id===id)));
    return true;
  }
  function dialog(m:Modal){formIntent.current++;setSearch('');setModal(m);setMenu('');setContext(undefined);setModalError('');if(!m)canvas.current?.focus();}
  function locate(ids:string[]){setSelected(ids);setPropertyFocus('');canvas.current?.locate(ids);}
  function showProperties(ids:string[]){setSelected(ids);setPropertyFocus(ids[0]??'');dialog('properties');}
  const loadPreview=useCallback((ref:string)=>load(ref,path),[load,path]);
  function open(p:string){requestedView.current='schematic';parents.current=[];safely(()=>file.open(p));dialog('');}
  function child(symbol:string){const target=symbol.replace(/\.sym$/,'.sch'),local=path.split('/').slice(0,-1).concat(target).join('/');
    const exact=files.find(f=>f.path===local)??files.find(f=>f.path===target||f.path.endsWith('/'+target));
    if(exact)return exact.path;const candidates=files.filter(f=>base(f.path)===base(target));return candidates.length===1?candidates[0]!.path:undefined;}
  function descend(ref?:string){const target=ref&&child(ref);if(!target){report('No matching child schematic in this workspace.');return;}safely(async()=>{await file.open(target);parents.current.push(path);});}
  async function generate(){if(!path)return;setRight('Netlist');setRightClosed(0);const result=await api<Netlist>('netlist','POST',{path,text:writeSch(doc),format});setNetlists(n=>({...n,[path]:{result,doc}}));}
  function plot(n:string){setNet(n);const variable=dataset?.variables.find(v=>[n,'v('+n+')'].some(k=>k.toLowerCase()===v.name.toLowerCase()));if(variable){setSignals(s=>[...new Set([...s,variable.name])]);setDock('Waveforms');setDockClosed(0);}}
  async function insert(initial=lastInstance.current){
    if(!path)return;
    setFormPlacement(initial);dialog('instance');
    try{setGroups(await api<SymbolGroup[]>('symbols'));}catch(e){setModalError(String(e));}
  }
  async function place(mode:Mode,placement:Placement){
    const targetPath=path,intent=formIntent.current;
    try{
      if(placement.symbol&&!(mode==='pin'&&path.endsWith('.sym')))await load(placement.symbol,path);
      if(currentPath.current!==targetPath||intent!==formIntent.current)return;
      if(mode==='place')lastInstance.current=placement;
      dialog('');lastView.current=undefined;canvas.current?.choose(mode,placement);
    }catch(e){setModalError(String(e));}
  }
  const currentPath=useRef(path);currentPath.current=path;
  const previousModal=useRef<Modal>('');
  useLayoutEffect(()=>{
    if(previousModal.current&&!modal&&!file.conflict)canvas.current?.focus();
    previousModal.current=modal;
  },[modal,file.conflict]);
  function startSimulation(doc:SchDocument){if(!service.connected){report('Connect to the local server to simulate.');return;}if(run&&!run.done)return;setDock('Run log');setDockClosed(0);setStartupLogs(old=>({...old,[path]:''}));
    safely(async()=>{try{await service.simulate(path,doc);}catch(e){setStartupLogs(old=>({...old,[path]:String(e)}));report(String(e));
      const result=await api<Netlist>('netlist','POST',{path,text:writeSch(doc),format:'spice'});setNetlists(n=>({...n,[path]:{result,doc}}));}});}
  function runCommand(c:Command){
    setMenu('');setContext(undefined);
    if(c==='Select'){
      if(modal){dialog('');return;}
      canvas.current?.escape();return;
    }
    if(c==='Repeat'){
      if(lastView.current)runCommand(lastView.current);else canvas.current?.repeat();return;
    }
    if(c==='Command palette'||c==='Shortcuts'||c==='New schematic'||c==='Open file'||c==='Tools'||c==='Library Manager'||c==='Editor Options'){
      dialog(({ 'Command palette':'commands',Shortcuts:'shortcuts','New schematic':'new','Open file':'files',Tools:'tools','Library Manager':'manager','Editor Options':'options'} as const)[c]);return;
    }
    if(c==='Command Options'){
      const {mode,placement}=canvasStatus;
      if(placement){
        if(mode==='place'){void insert(placement);return;}
        setFormPlacement(placement);dialog(mode==='pin'?'pin':mode==='label'?'label':'note');return;
      }
      dialog(mode==='select'?'options':'active');return;
    }
    if(c==='Assistant'){setRightClosed(right==='Assistant'?1-rightClosed:0);setRight('Assistant');return;}
    if(c==='Navigator'){setLeftClosed(v=>1-v);return;}
    if(c==='Simulation dock'){setDockClosed(v=>1-v);return;}
    if(c==='Waveforms'||c==='Run log'){setDock(c);setDockClosed(0);return;}
    if(!path){report('Open or create a schematic first.');return;}
    if(c==='Create Instance'){void insert();return;}
    if(c==='Pin'||c==='Text'||c==='Wire Name'){
      setFormPlacement(undefined);dialog(c==='Pin'?'pin':c==='Text'?'note':'label');return;
    }
    if(modal)dialog('');
    const mode=toolModes[c];
    if(mode){
      if(mode==='paste'&&!clipboard.length){report('Copy a schematic object first.');return;}
      if(mode==='descend'&&selected.length&&!device){report('Select a subcircuit instance to descend.');return;}
      lastView.current=undefined;canvas.current?.choose(mode);return;
    }
    const pan=panKeys[c];
    if(pan){if(canvasStatus.mode==='select')lastView.current=c;canvas.current?.pan(pan.x,pan.y);return;}
    if(c==='Test environment'){setTab(tab==='test'?'schematic':'test');return;}
    if(c==='Select all'){canvas.current?.selectAll();return;}if(c==='Deselect all'){setSelected([]);return;}
    if(c==='Clear highlights'){setNet('');setHighlights({});return;}
    if(c==='Highlight net'){
      const n=canvasStatus.net;
      if(!n){report('Point at a wire or pin to highlight its net.');return;}
      const ink=colours[colourIndex.current++%colours.length]!;
      setHighlights(previous=>{const next={...previous};if(next[n])delete next[n];else next[n]=ink;return next;});return;
    }
    if(c==='Check'||c==='Check and save'){
      setChecked(doc);
      const diagnostics=connect(doc,r=>lib.get(r)??null,path).diagnostics;
      const count=diagnostics.filter(d=>d.severity==='error').length;
      report(count?'Check found '+count+' errors':diagnostics.length?'Check found '+diagnostics.length+' warnings':'Check passed');
      if(c==='Check'||count)return;
      c='Save';
    }
    if(c==='Save'){safely(async()=>{await file.save();await service.refreshWorkspace();});return;}
    if(c==='Close file'){file.close(path);return;}
    if(c==='Create symbol from pins'){
      if(path.endsWith('.sym')){report('Open a schematic to generate its symbol.');return;}
      dialog('symbol');setSearch(path.replace(/\.sch$/,'.sym'));return;
    }
    if(c==='Compare old / new'){if(ops.length)setOld(v=>!v);return;}
    if(c==='Fit schematic'){if(canvasStatus.mode==='select')lastView.current=c;canvas.current?.fit();return;}
    if(c==='Zoom in x2'||c==='Zoom out x2'){if(canvasStatus.mode==='select')lastView.current=c;canvas.current?.zoom(c==='Zoom in x2'?2:.5);return;}
    if(c==='Return to parent'){const parent=parents.current.pop();if(parent)safely(()=>file.open(parent));else report('No parent schematic.');return;}
    if(c==='Generate netlist'){safely(generate);return;}
    if(c==='Simulate'){startSimulation(doc);return;}
    if(c==='Stop simulation'){if(run&&!run.done)safely(()=>service.stopRun(run.id));return;}
    if(proposal||old){report('Resolve the schematic comparison before editing.');return;}
    if(c==='Undo'||c==='Redo'){
      lastView.current=c;
      const draft=file.get(path),stack=c==='Redo'?draft?.future:draft?.past;
      if(!stack?.length){report(c==='Undo'?'Nothing to undo':'Nothing to redo');return;}
      file.history(c==='Redo');
      const ids=new Set(stack.at(-1)?.records.map(r=>r.id));
      setSelected(previous=>previous.filter(id=>ids.has(id)));report(c==='Redo'?'Redid edit':'Undid edit');
    }
  }
  useEffect(()=>{
    const handle=(e:KeyboardEvent)=>{
      if(e.defaultPrevented)return;
      const target=e.target as Element|null;
      if(e.key==='Escape'&&context){e.preventDefault();setContext(undefined);return;}
      if(e.key==='Escape'&&modal&&isForm(modal)){e.preventDefault();dialog('');return;}
      if(target?.closest?.('input,textarea,select,dialog,[contenteditable]')||document.querySelector('dialog[open]'))return;
      if(e.key==='Escape'&&menu){setMenu('');e.preventDefault();return;}
      if(e.code==='Space'||e.key==='Enter'&&target?.closest?.('button'))return;
      const c=shortcut(e);if(c){e.preventDefault();if(!e.repeat||c in panKeys)safely(()=>runCommand(c));}
    };
    window.addEventListener('keydown',handle);return()=>window.removeEventListener('keydown',handle);
  });
  function applyProperties(ids:string[],changes:Record<string,string|null>,text?:string){
    if(!Object.keys(changes).length&&text===undefined)return;
    let next=doc;
    for(const r of doc.records){
      if(!ids.includes(r.id))continue;
      if(r.kind==='instance'){
        next=edit(next,Object.entries(changes).map(([key,value])=>({op:'set_prop',instance:r.id,key,value})),lib,path);
      }else if('props' in r){
        const props=Object.entries(changes).reduce((raw,[k,v])=>property(raw,k,v),r.props);
        if(props!==r.props||r.kind==='text'&&text!==undefined){
          const record={...r,props,dirty:true,...(r.kind==='text'&&text!==undefined?{text}:{})};
          next=edit(next,[{op:'replace_records',replacements:new Map([[r.id,record]])}],lib,path);
        }
      }
    }
    commit(next);
  }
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
  async function createFile(e:React.FormEvent){
    e.preventDefault();
    const source=modal==='copyfile'?copySource.current:'',sym=modal==='symbol',ext=sym?'.sym':'.sch';
    const requested=search.trim();if(!requested)return;
    const stem=(p:string)=>p.replace(/\.(sch|sym)$/,'');
    const sources=source?managerViews.filter(v=>stem(v.path)===stem(source)):[];
    const destinations=sources.length?sources.map(v=>({src:v.path,key:stem(requested)+(v.kind==='sym'?'.sym':'.sch')})):
      [{src:'',key:requested.endsWith(ext)?requested:requested+ext}];
    const unavailable=({key}:{key:string})=>key.startsWith('/')||key.split('/').some(s=>!s||s==='.'||s==='..')||files.some(f=>f.path===key)||file.get(key);
    if(destinations.some(unavailable)){setModalError('Choose an unused workspace-relative cell name.');return;}
    const intent=formIntent.current;
    try{
      const drafts=await Promise.all(destinations.map(async({src,key})=>({key,src,doc:src?
        (file.get(src)?.doc??parseSch((await api<{text:string}>('file?path='+encodeURIComponent(src))).text)):
        sym?makeSymbol(doc,lib):blank()})));
      if(intent!==formIntent.current)return;
      if(drafts.some(unavailable)){setModalError('A destination view is already open.');return;}
      // Open the view used to invoke Copy as the active draft.
      for(const draft of drafts.sort((a,b)=>Number(a.src===source)-Number(b.src===source)))file.create(draft.key,draft.doc);
      parents.current=[];dialog('');
    }catch(e){setModalError(String(e));}
  }
  const managerViews=[...files,...file.files.filter(f=>!files.some(row=>row.path===f.path)).map(f=>({path:f.path,kind:f.path.endsWith('.sym')?'sym':'sch'}))];
  function browseProperties(step:number){
    const records=selection.length>1?selection:visible.records.filter(r=>'props' in r);
    if(!records.length)return;
    const next=records[(records.findIndex(r=>r.id===focus?.id)+step+records.length)%records.length]!;
    setPropertyFocus(next.id);if(selection.length<2)setSelected([next.id]);
  }
  function contextPosition(at:Target){
    const r=document.querySelector('[data-testid=schematic-canvas]')?.getBoundingClientRect();
    return {left:Math.min(innerWidth-180,(r?.left??0)+at.screen.x),top:Math.min(innerHeight-205,(r?.top??0)+at.screen.y)};
  }
  function runContext(c:Command,id:string){
    setContext(undefined);
    const mode=toolModes[c];
    if(mode){lastView.current=undefined;canvas.current?.choose(mode,undefined,[id]);}
  }
  const fileEditor=<form onSubmit={createFile}><label>Workspace file name
    <input data-initial-focus required className="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder={modal==='symbol'?'cell.sym':'cell.sch'}/>
  </label><button className="btn primary">Create</button></form>;
  const fileRows=(filter:string)=>files.filter(f=>f.path.toLowerCase().includes(filter.toLowerCase())).map(f=><button key={f.path} aria-current={f.path===path} onClick={()=>open(f.path)} title={f.path}>{cell(f.path)} <span className="v">{f.kind}</span>{file.get(f.path)?.doc!==file.get(f.path)?.saved&&<span className="dot"/>}</button>);
  return <main className="app" data-skin={['a','b','c'].includes(skin)?skin:'c'} data-testid="workbench">
  <div className="wintitle">Ω &nbsp; {path?base(path)+' — ':''}ohmbench</div>
  <div className="menubar">{['File','Edit','View','Create','Check','Simulation','Options','Window','Help'].map(m=><div className="menuitem" key={m}><button aria-expanded={menu===m} onClick={()=>setMenu(menu===m?'':m)}>{m}</button>{menu===m&&<div className="menulist">{commands.filter(c=>c[2]===m).map(c=><button key={c[0]} onClick={()=>launch(c[0])}>{c[0]}<kbd>{c[1]}</kbd></button>)}</div>}</div>)}</div>
  <header className="hdr"><Toolbar mode={canvasStatus.mode} launch={launch}/>
  {ops.length>0&&<span>{proposal?'Proposed changes':'Applied changes'}</span>}<div className="spacer"/>
  <button className="hbtn" aria-expanded={!leftClosed} onClick={()=>setLeftClosed(v=>1-v)}>Navigator</button>
  <button className="hbtn" aria-expanded={!rightClosed} onClick={()=>{setRight('Assistant');setRightClosed(v=>right==='Assistant'?1-v:0);}}>Assistant</button>
  {ws?.pdks?.length?<select aria-label="Process design kit" value={ws.pdk??''} onChange={e=>{const pdk=e.target.value;safely(async()=>{
    await api('workspace/pdk','POST',{pdk});cache.current=new Map();setLibCache({});setNetlists({});service.resetPdk();await service.refreshWorkspace();
  });}}><option value="" disabled>Select PDK</option>{ws.pdks.map(name=><option key={name}>{name}</option>)}</select>:<span className="pdk">{ws?.pdk||'PDK —'}</span>}<button className="hbtn" data-testid="command-palette" onClick={()=>dialog('commands')}>Search</button>
  <button className="hbtn primary" data-testid="simulate" disabled={!path||!service.connected||service.starting||path.endsWith('.sym')} onClick={()=>launch(activeRun?'Stop simulation':'Simulate')}>{activeRun?'Stop':service.starting?'Starting…':'Simulate'}</button></header>
  <div className="main" onPointerDown={()=>{if(menu)setMenu('');if(context)setContext(undefined);}} style={{gridTemplateColumns:
    (leftClosed?'0px 0px':'clamp(145px,'+lw+'px,21vw) 4px')+' minmax(0,1fr) '+(rightClosed?'0px 0px':'4px clamp(235px,'+rw+'px,29vw)')}}>
  <aside className="pane left" aria-label="Design" hidden={!!leftClosed}>
  <div className="navscroll">
  {sections('Navigator',<>{named.filter(r=>!['ipin','opin','iopin','label'].includes(definition(r,lib)?.type??'')).map(r=><button key={r.id} aria-current={selected.includes(r.id)} onClick={()=>locate([r.id])} onDoubleClick={()=>showProperties([r.id])}>{nameOf(r)} <span className="v">{cell(r.symbol)}</span></button>)}</>)}
  {sections('Nets',<>{connectivity?.nets.map(n=>{const ids=[...n.wireIds,...new Set(n.pins.map(p=>p.instanceId))];
    return <button key={n.name} aria-current={net===n.name} onClick={()=>{locate(ids);plot(n.name);}} onDoubleClick={()=>showProperties(ids)}>{n.name}</button>;})}</>)}
  {sections('Pins',<>{named.filter(r=>['ipin','opin','iopin'].includes(definition(r,lib)?.type??'')).map(r=><button key={r.id} aria-current={selected.includes(r.id)} onClick={()=>locate([r.id])} onDoubleClick={()=>showProperties([r.id])}>{attrs(r.props).lab??nameOf(r)}</button>)}</>)}
  {sections('Files',<>{fileRows('')}{!files.length&&<p className="hint sidehint">{ws?'No schematic files':'Workspace unavailable'}</p>}<button className="sideact" data-testid="new-file" onClick={()=>dialog('new')}>＋ New schematic</button></>)}
  {sections('Hierarchy',<>{path&&<button aria-current="true" onClick={()=>setTab('schematic')}>▾ {cell(path)}</button>}{named.filter(r=>child(r.symbol)).map(r=><button key={r.id} className="ind" onClick={()=>descend(r.symbol)}>↳ {nameOf(r)} <span className="v">{cell(r.symbol)}</span></button>)}{!!parents.current.length&&<button onClick={()=>launch('Return to parent')}>↑ Parent</button>}</>)}
  {sections('Testbenches',<>{files.filter(f=>f.kind==='sch'&&/(?:^|[/_.-])(?:tb|testbench)(?:[/_.-]|$)/i.test(f.path)).map(f=><button key={f.path} onClick={()=>safely(async()=>{requestedView.current='test';await file.open(f.path);setTab('test');})}>{cell(f.path)}</button>)}{path&&<button onClick={()=>setTab('test')}>Analog test <span className="v">{cell(path)}</span></button>}</>)}
  <section><h2>Design variables</h2>{env.vars.length?env.vars.map((v,i)=><div className="kv" key={i}><span>{v.name}</span>{v.value}</div>):<p className="hint sidehint">No parameters</p>}</section>
  <section className="outs"><h2>Outputs / measures</h2>{[...new Set([...env.outputs.map(o=>o.name),...Object.keys(run?.measures??{})])].map(n=><button key={n} onClick={()=>setTab('test')}><span className="n">{n}</span><span className="v">{fmt(matchingRun?run?.measures[n]:undefined)}</span></button>)}{!env.outputs.length&&!Object.keys(run?.measures??{}).length&&<p className="hint sidehint">No measures</p>}</section></div>
  {!propertyClosed&&<Splitter label="Resize property editor" vertical onDelta={d=>setPropertyHeight(h=>Math.max(100,Math.min(420,h-d)))}/>}
  <div className={'propertydock'+(propertyClosed?' collapsed':'')} style={{flexBasis:propertyClosed?22:propertyHeight}}>
    <div className="dockheading"><button aria-expanded={!propertyClosed} onClick={()=>setPropertyClosed(v=>1-v)}>{propertyClosed?'▸':'▾'} Property Editor</button></div>
    <div className="inspectbody" hidden={!!propertyClosed}><label className="field">Device<select aria-label="Inspect device" value={device?.id??''} onChange={e=>{setPropertyFocus('');setSelected(e.target.value?[e.target.value]:[]);}}><option value="">Select a device</option>{named.map(r=><option key={r.id} value={r.id}>{nameOf(r)}</option>)}</select></label>{focus?<><h3>{device?deviceName:focus.kind}</h3><div className="hint mono">{device?.symbol??focus.id}</div><h4>Attributes</h4>{Object.entries(properties).map(([k,v])=><label className="field" key={focus.id+k+v}><span>{k}</span><textarea aria-label={k} rows={v.includes('\n')?4:1} defaultValue={v} onKeyDown={e=>{
    if(e.key==='Escape'){e.currentTarget.value=v;e.currentTarget.blur();canvas.current?.focus();}
    if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.currentTarget.blur();canvas.current?.focus();}
  }} onBlur={e=>{if(v!==e.target.value)safely(()=>applyProperties([focus.id],{[k]:e.target.value}));}}/></label>)}
  {device&&<form className="fieldadd" onSubmit={e=>{e.preventDefault();if(/^[\w:]+$/.test(formKey)){safely(()=>applyProperties([focus.id],{[formKey]:formValue}));setFormKey('');setFormValue('');}}}><input aria-label="Attribute name" placeholder="Attribute" required value={formKey} onChange={e=>setFormKey(e.target.value)}/><input aria-label="Attribute value" placeholder="Value" value={formValue} onChange={e=>setFormValue(e.target.value)}/><button className="btn">Add</button></form>}
  {device&&<><h4>Operating point</h4>{opFields(op,device?.symbol).map(f=><div className="kv" key={f.key}><span>{f.key}</span>{f.text}</div>)}</>}</>:<p>Select a device, wire, or drawing on the schematic.</p>}
  {connectivity?.nets.length? <><h4>Nets</h4><select aria-label="Highlight net" value={net} onChange={e=>plot(e.target.value)}><option value="">Select a net</option>{connectivity.nets.map(n=><option key={n.name}>{n.name}</option>)}</select></>:null}</div></div></aside>
  {!leftClosed&&<Splitter className="left-splitter" label="Resize design pane" onDelta={d=>setLw(x=>Math.max(145,Math.min(innerWidth*.21,x+d)))}/>}
  <section className="pane center"><div className="tabs" role="tablist" aria-label="Open views">{file.files.map(f=>tabButton(cell(f.path)+' · '+(f.path.endsWith('.sym')?'symbol':'schematic')+(f.doc!==f.saved?' •':''),f.path===path&&tab==='schematic',()=>{safely(()=>file.open(f.path));setTab('schematic');},'file-tab'))}{tabButton('Analog test',tab==='test',()=>setTab('test'),'test-environment-tab')}{path&&<button className="tabclose" aria-label={'Close '+base(path)} title="Close current file" onClick={()=>file.close(path)}>×</button>}</div>
  <div className="vhead"><span className="t">{tab==='test'?'Analog test':path.endsWith('.sym')?'Symbol':'Schematic'}</span><span className="meta">{path||'No open file'}</span><div className="spacer"/><button className="btn" onClick={()=>launch('Fit schematic')} title="Fit schematic (f)">Fit</button><button className="btn" disabled={!ops.length} aria-pressed={old} data-testid="compare" onClick={()=>setOld(v=>!v)}>Compare{ops.length?(old?' · Old':' · New'):''} <kbd>b</kbd></button><button className="btn" data-testid="save" disabled={!path||file.file?.doc===file.file?.saved} onClick={()=>launch('Save')}>Save</button></div>
  <div className={'editorzone '+(tab==='test'?'testview':'')}><Schematic ref={canvas} doc={visible} lib={lib} path={path} skin={skin} selection={selectionIds} select={ids=>{setSelected(ids);setPropertyFocus('');}}
    commit={commit} error={report} connectivity={connectivity} options={editorOptions} status={setCanvasStatus} net={net} highlights={highlights}
    changes={stale?NO_OPS:ops} before={before} proposed={!old} op={data??EMPTY_OP} nodes={matchingRun?run?.op?.nodes:undefined}
    marks={marks} mark={stroke=>setMarks(s=>[...s,stroke])} properties={showProperties}
    descend={id=>descend(named.find(r=>r.id===id)?.symbol)} clipboard={clipboard} remember={setClipboard}
    context={setContext} repeatView={()=>launch('Repeat')} clearViewRepeat={()=>{lastView.current=undefined;}}/>
  {!path&&<div className="start"><b>Open a schematic</b><div className="actions"><button className="btn" onClick={()=>dialog('files')}>Browse files</button><button className="btn primary" onClick={()=>dialog('new')}>New schematic</button></div></div>}
  {path.endsWith('.sym')&&<div className="symboltools">{(['Line','Box','Arc','Pin','Text'] as const).map(c=><button className="btn" key={c} onClick={()=>launch(c)}>{c}</button>)}</div>}
  {device&&op&&tab!=='test'&&<div className="insp"><div className="id"><b>{deviceName}</b><span>{cell(device.symbol)}</span></div><div className="grid">{opFields(op,device?.symbol).map(v=><div key={v.key}><i>{v.key}</i>{v.text}</div>)}</div></div>}
  </div>
  {tab==='test'&&path&&<TestEnvironment doc={doc} lib={lib} path={path} commit={commit} measures={matchingRun?run?.measures??{}:{}} error={report} running={activeRun} canRun={service.connected&&!service.starting&&!path.endsWith('.sym')} run={()=>launch('Simulate')} stop={()=>launch('Stop simulation')} plot={()=>launch('Waveforms')}/>}
  {!dockClosed&&<Splitter label="Resize waveform dock" vertical onDelta={d=>setDh(x=>Math.max(92,Math.min(innerHeight*.45,x-d)))}/>}
  <section className="dock" style={{flexBasis:dockClosed?'26px':'min('+dh+'px,42vh)'}}><div className="rtabs" role="tablist" aria-label="Simulation results">{['Waveforms','Run log','Tool log'].map(v=>tabButton(v,dock===v,()=>{setDock(v);setDockClosed(0);} ))}<button className="btn" aria-label={dockClosed?'Expand results':'Collapse results'} onClick={()=>setDockClosed(v=>1-v)}>{dockClosed?'▴':'▾'}</button><div className="spacer"/>{!!run?.datasets.length&&<select aria-label="Waveform dataset" value={datasetIndex} onChange={e=>setDatasetIndex(Number(e.target.value))}>{run.datasets.map((d,i)=><option value={i} key={i}>{d.plot}</option>)}</select>}</div>
  {!dockClosed&&((startupLogs[path]||run?.exitCode)?<div className="simerror" role="alert">Simulation failed · {startupLogs[path]||run?.error||'Exit '+run?.exitCode}</div>:run?.warning?<div className="simerror simwarn" role="status">Finished with a problem · {run.warning}</div>:null)}
  <div className="wavepanel" hidden={!!dockClosed||dock!=='Waveforms'}><Waveform data={dataset} names={signals} setNames={setSignals} skin={skin}/></div>
  {!dockClosed&&dock!=='Waveforms'&&(dock==='Tool log'?<><select aria-label="Tool job" value={service.jobId} onChange={e=>service.setJobId(e.target.value)}>{Object.keys(service.jobs).map(j=><option key={j}>{j}</option>)}</select><pre className="log">{service.jobs[service.jobId]?.join('\n')||'No tool output'}</pre></>:<div className="log" role="log">{startupLogs[path]&&<p>{startupLogs[path]}</p>}{errors.map((d,i)=><button key={'diagnostic'+i} onClick={()=>locate(d.recordIds)}>{d.message}</button>)}{run?.lines.length?run.lines.map((line,i)=>{const r=named.find(r=>line.toLowerCase().split(/[^\w.]+/).includes(nameOf(r).toLowerCase()));return r?<button key={i} onClick={()=>locate([r.id])}>{line}</button>:<div key={i}>{line}</div>;}):'No simulation output'}</div>)}</section></section>
  {!rightClosed&&<Splitter className="right-splitter" label="Resize inspector pane" onDelta={d=>setRw(x=>Math.max(250,Math.min(innerWidth*.29,x-d)))}/>}
  <aside className="pane right" hidden={!!rightClosed}><div className="rtabs" role="tablist" aria-label="Inspector">{['Assistant','Properties','Netlist'].map(v=>tabButton(v,right===v,()=>{if(v==='Properties'){setLeftClosed(0);setPropertyClosed(0);}setRight(v);},v.toLowerCase()+'-tab'))}</div>
  {right==='Assistant'?<Assistant account={service.account} messages={chat.messages} pending={chat.pending} connected={service.connected} path={path} mentions={[...new Set([...named.map(nameOf),...(connectivity?.nets.map(n=>n.name)??[])])]} selected={selection.map(r=>r.kind==='instance'?nameOf(r):r.id)} marks={marks.length} clearMarks={()=>setMarks([])} auth={service.auth} refresh={()=>safely(service.refreshAccount)} login={method=>safely(()=>service.login(method))} send={text=>safely(()=>/^(undo|geri al)[.!]?$/i.test(text)?file.history(false):service.send(path,doc,text,[...selected,...marks.map(stroke=>'markup:'+JSON.stringify(stroke))],run?.id,careful,r=>lib.get(r)??null))} stop={()=>safely(service.stopChat)} changes={chat.finished&&(review||stale||projected.error)?chat.finished.ops.length:0} stale={stale||!!projected.error} careful={careful} setCareful={setCareful} review={review} setReview={setReview} accept={()=>{const simulate=chat.finished?.simulate;acceptEdits();if(simulate)startSimulation(projected.doc);}} discard={()=>{chat.clear();setOld(false);}}/>:
  right==='Properties'?<div className="inspectbody"><button onClick={()=>{setLeftClosed(0);launch('Properties');}}>Edit selected objects</button></div>:
  <div className="inspectbody"><div className="actions"><select aria-label="Netlist format" value={format} onChange={e=>setFormat(e.target.value)}>{['spice','spectre','verilog','vhdl','tedax'].map(n=><option key={n}>{n}</option>)}</select><button className="btn" disabled={!path} onClick={()=>safely(generate)}>Generate</button></div>{errors.map((err,i)=><button className="diagnostic" key={i} onClick={()=>locate(err.recordIds)}>{err.severity} · {err.message}</button>)}<pre className="netlist">{netlists[path]?.doc===doc?netlists[path]?.result.text:'Generate a netlist for the current document.'}</pre></div>}</aside></div>
  <footer className="cadstatus">
    <div className="commandline"><strong role="status">{canvasStatus.mode==='select'?projected.error||libError||topology.error||status:canvasStatus.prompt}</strong>
      {canvasStatus.mode!=='select'&&<span className="statusmsg" title={status}>{status}</span>}
      {!!errors.length&&<details className="checklist"><summary>{errors.filter(d=>d.severity==='error').length} errors · {errors.filter(d=>d.severity==='warning').length} warnings</summary>
        <div>{errors.map((d,i)=><button key={i} onClick={e=>{locate(d.recordIds);e.currentTarget.closest('details')?.removeAttribute('open');}}>{d.severity} · {d.message}</button>)}</div></details>}
      {!errors.length&&<span>{checked===doc?'Check passed':'Unchecked'}</span>}</div>
    <div className="status"><span className="w">{service.connected?'Connected':'Offline'}</span><span>{canvasStatus.mouse}</span><div className="spacer"/>
      <span>X {canvasStatus.point?.x.toFixed(1)??'—'} &nbsp; Y {canvasStatus.point?.y.toFixed(1)??'—'}</span>
      {canvasStatus.delta&&<span>dX {canvasStatus.delta.x.toFixed(1)} &nbsp; dY {canvasStatus.delta.y.toFixed(1)}</span>}
      <span>Sel {selection.length}</span><span>Grid {editorOptions.grid} · Snap {editorOptions.snap}</span><button onClick={()=>dialog('shortcuts')}>Keys ?</button></div>
  </footer>
  {context&&<div role="menu" className="contextmenu" style={contextPosition(context)}>{(context.hits.length?
    ['Properties','Stretch','Move','Copy','Rotate','Delete',...(context.instance?['Descend']:[])]:
    ['Create Instance','Wire','Pin','Wire Name','Fit schematic','Zoom to box','Editor Options']).map(c=><button role="menuitem" key={c} onClick={()=>{
      const id=c==='Descend'?context.instance:context.hits[0];
      if(id&&(c==='Descend'||!context.hits.some(hit=>selected.includes(hit))))runContext(c as Command,id);
      else launch(c as Command);
    }}>{c}<kbd>{commands.find(row=>row[0]===c)?.[1]}</kbd></button>)}</div>}
  {modal&&isForm(modal)&&<Floating key={modal} title={formTitles[modal as keyof typeof formTitles]} close={()=>dialog('')}>
    {modal==='files'&&<><input className="search" data-initial-focus aria-label="Search" placeholder="Search…" value={search} onChange={e=>setSearch(e.target.value)}/>
      <div className="choices">{fileRows(search)}{!files.length&&<p>No workspace files available.</p>}</div></>}
    {(modal==='new'||modal==='symbol'||modal==='copyfile')&&fileEditor}
    {modal==='instance'&&<InstanceForm groups={groups} lib={lib} load={loadPreview} initial={formPlacement} apply={p=>void place('place',p)}/>}
    {(modal==='pin'||modal==='label'||modal==='note')&&<PlacementForm mode={modal==='note'?'text':modal} initial={formPlacement} apply={p=>void place(modal==='note'?'text':modal,p)}/>}
    {modal==='properties'&&focus&&<PropertiesForm key={focus.id} records={selection} current={focus} def={focus.kind==='instance'?definition(focus,lib):undefined}
      apply={(ids,changes,text)=>{safely(()=>applyProperties(ids,changes,text));dialog('');}}
      previous={()=>browseProperties(-1)} next={()=>browseProperties(1)}/>}
    {modal==='manager'&&<LibraryManager views={managerViews} open={open} create={library=>{dialog('new');if(library!=='.')setSearch(library+'/');}} copy={source=>{copySource.current=source;dialog('copyfile');setSearch(source.replace(/\.(sch|sym)$/,'_copy'));}}/>}
    {modal==='options'&&<OptionsForm value={editorOptions} skin={skin} setSkin={setSkin} apply={o=>{setOptions(JSON.stringify(o));dialog('');}}/>}
    {modal==='active'&&<div className="actions"><span>{canvasStatus.prompt}</span>
      {['wire','bus'].includes(canvasStatus.mode)&&<button onClick={()=>canvas.current?.elbow()}>Elbow · {canvasStatus.vertical?'vertical first':'horizontal first'}</button>}
      <button onClick={()=>dialog('options')}>Snap and gravity…</button></div>}
    {modalError&&<p role="alert">{modalError}</p>}
  </Floating>}
  {modal&&!isForm(modal)&&<Dialog title={({commands:'Command palette',shortcuts:'Keyboard shortcuts',files:'Open file',new:'New schematic',symbol:'Create symbol from schematic pins',copyfile:'Copy cell',tools:'External tools'} as Record<string,string>)[modal]!} close={()=>dialog('')}>
  {modal==='commands'&&<input className="search" autoFocus value={search} aria-label="Search" placeholder="Search…" onChange={e=>setSearch(e.target.value)}
    onKeyDown={e=>{if(e.key==='Enter'&&modal==='commands'){const first=commands.find(c=>c[0].toLowerCase().includes(search.toLowerCase()));if(first)launch(first[0]);}}}/>}
  {modal==='commands'&&<div className="choices">{commands.filter(c=>c[0].toLowerCase().includes(search.toLowerCase())).map(c=><button onClick={()=>launch(c[0])} key={c[0]}>{c[0]}<kbd>{c[1]}</kbd></button>)}</div>}
  {modal==='shortcuts'&&<div className="choices">{commands.filter(c=>c[1]).map(c=><div key={c[0]}>{c[0]}<kbd>{c[1]}</kbd></div>)}<div>Pan<kbd>Middle drag / Space + drag</kbd></div><div>Box zoom<kbd>Right drag</kbd></div><div>Wire elbow or placement rotation<kbd>Right click</kbd></div><div>Instance properties / descend<kbd>Double-click / Shift+double-click</kbd></div></div>}
  {modal==='tools'&&<ToolMenu tools={service.tools} workspace={ws} path={path} runId={run?.id} hasWave={!!run?.datasets.length} connected={service.connected} launch={async(id,action,input,extracted,setup)=>{
    const wave=(id==='gaw'||id==='gtkwave')&&run?.datasets.length&&input===path;
    let target=wave?undefined:input;
    if((id==='ngspice'||id==='xyce')&&input.endsWith('.sch')){
      const current=file.get(input);
      const result=await api<Netlist>('netlist','POST',{path:input,format:'spice',text:current?writeSch(current.doc):undefined});
      const errors=result.diagnostics.filter(d=>d.severity==='error');if(errors.length)throw Error(errors.map(d=>d.message).join('\n'));target=result.file;
    }
    await service.tool(id,action,target,wave?run?.id:undefined,extracted,setup);dialog('');setDock('Tool log');setDockClosed(0);
  }}/>}
  {modalError&&<p role="alert">{modalError}</p>}</Dialog>}
  {file.conflict&&<Dialog title="File changed on disk" close={()=>file.setConflict(null)}><p>{file.conflict.path} {file.conflict.disk?'has a different disk version. Reload it or replace that version with your open schematic.':'was removed from disk. You can recreate it from your open schematic.'}</p><div className="actions"><button className="btn" onClick={()=>file.setConflict(null)}>Keep editing</button>{file.conflict.disk&&<button className="btn" onClick={()=>safely(()=>file.resolve('reload'))}>Reload disk version</button>}<button className="btn" onClick={()=>safely(()=>file.resolve('overwrite'))}>{file.conflict.disk?'Overwrite':'Recreate file'}</button></div></Dialog>}
  </main>;
}
