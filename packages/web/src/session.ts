import {useEffect,useRef,useState} from 'react';
import {api,listen,raw,type Account,type Event,type Workspace,type Tool,type OpData} from './api';
import {mapEditIds} from './model';
import {parseRaw,parseSch,writeSch,type SchDocument,type WaveDataset,type EditOp} from './coreAdapter';
import type {Message} from './Assistant';
export interface Run {id:string;path?:string;doc?:SchDocument;done?:boolean;exitCode?:number;error?:string;warning?:string;lines:string[];datasets:WaveDataset[];measures:Record<string,number>;op?:OpData}
interface Turn {recordIds:Map<string,string>;path:string;base:SchDocument;question:string;answer:string;ops:EditOp[];done:boolean}
export function useSession(report:(s:string)=>void,changed:(path:string,mtime:number)=>void,remote:(args:string[])=>Promise<string>) {
  const [workspace,setWorkspace]=useState<Workspace>(),[tools,setTools]=useState<Tool[]>([]),[account,setAccount]=useState<Account|null>(),[connected,setConnected]=useState(false);
  const [auth,setAuth]=useState<{authUrl?:string;verificationUrl?:string;userCode?:string}>();
  const [runs,setRuns]=useState<Record<string,Run>>({}),[runIds,setRunIds]=useState<Record<string,string>>({}),[starting,setStarting]=useState(false);
  const [jobs,setJobs]=useState<Record<string,string[]>>({}),[jobId,setJobId]=useState('');
  const [turns,setTurns]=useState<Record<string,Turn>>({}),[sending,setSending]=useState(false);
  const early=useRef(new Map<string,Extract<Event,{type:'assistant.done'|'assistant.delta'}>[]>()),known=useRef(new Set<string>());
  const requesting=useRef(false),launching=useRef(false);
  const fq=(e:unknown)=>report(e instanceof Error?e.message:String(e));
  function patchRun(id:string,modify:(run:Run)=>Partial<Run>){setRuns(all=>{const r=all[id]??{id,lines:[],datasets:[],measures:{}};return {...all,[id]:{...r,...modify(r)}};});}
  async function refreshWorkspace(){setWorkspace(await api<Workspace>('workspace'));}
  async function refreshAccount(){
    try{
      const res=await api<Account>('assistant/account');
      setAccount(res);
      if(res.signedIn)setAuth(undefined);
    }catch(error){
      setAccount(previous=>previous??null);
      throw error;
    }
  }
  async function inventory(){await Promise.allSettled([refreshWorkspace().catch(fq),api<Tool[]>('tools').then(setTools).catch(fq),refreshAccount().catch(fq)]);}
  function message(e:Extract<Event,{type:'assistant.done'|'assistant.delta'}>){
    if(!known.current.has(e.turnId)){if(requesting.current){const list=early.current.get(e.turnId)??[];list.push(e);early.current.set(e.turnId,list);}return;}
    setTurns(t=>{const prev=t[e.turnId];if(!prev)return t;return {...t,[e.turnId]:{...prev,answer:e.type==='assistant.delta'?prev.answer+e.text:e.error||e.message||prev.answer,ops:e.type==='assistant.done'&&!e.error?mapEditIds(e.ops,prev.recordIds):prev.ops,done:e.type==='assistant.done'}};});
  }
  async function event(e:Event){
    if(e.type==='assistant.account')await refreshAccount();
    if(e.type==='assistant.done'||e.type==='assistant.delta')message(e);
    if(e.type==='file.changed'){changed(e.path,e.mtime);await refreshWorkspace();}
    if(e.type==='sim.log')patchRun(e.runId,r=>({lines:[...r.lines.slice(-4999),e.line]}));
    if(e.type==='sim.done'){
      patchRun(e.runId,r=>({done:true,exitCode:e.exitCode,error:e.error,warning:e.warning,measures:e.measures,lines:[...r.lines,e.error||'Simulation finished with exit code '+e.exitCode]}));
      if(e.exitCode===0){const id=encodeURIComponent(e.runId);
        await Promise.allSettled([...(e.raws.length?[raw(e.runId).then(buf=>{const datasets=parseRaw(buf);patchRun(e.runId,()=>({datasets}));}).catch(fq)]:[]),
          api<OpData>('simulate/'+id+'/op').then(op=>patchRun(e.runId,()=>({op}))).catch(fq)]);
      }
    }
    if(e.type==='tool.log'||e.type==='tool.done'){const line=e.type==='tool.log'?e.line:e.summary+' · exit '+e.exitCode;setJobs(j=>({...j,[e.jobId]:[...(j[e.jobId]??[]).slice(-4999),line]}));}
  }
  const handler=useRef(event),remoteHandler=useRef(remote);handler.current=event;remoteHandler.current=remote;
  useEffect(()=>{void inventory();return listen(e=>{handler.current(e).catch(fq);},setConnected,args=>remoteHandler.current(args));},[]);
  async function simulate(path:string,doc:SchDocument){if(launching.current)return;launching.current=true;setStarting(true);try{
    const {runId}=await api<{runId:string}>('simulate','POST',{path,text:writeSch(doc),simulator:'ngspice'});
    patchRun(runId,()=>({path,doc}));setRunIds(ids=>({...ids,[path]:runId}));return runId;}finally{setStarting(false);launching.current=false;}}
  async function tool(id:string,action:string,path?:string,runId?:string,extracted?:string,setup?:string){const res=await api<{jobId:string}>('tools/'+encodeURIComponent(id)+'/'+encodeURIComponent(action),'POST',{path,runId,extracted,setup});setJobId(res.jobId);setJobs(j=>({...j,[res.jobId]:j[res.jobId]??[]}));}
  async function send(path:string,base:SchDocument,text:string,selection:string[],runId?:string){if(requesting.current)return;requesting.current=true;setSending(true);try{
    const schematic=writeSch(base),parsed=parseSch(schematic);
    const recordIds=new Map<string,string>(),wireIds=new Map<string,string>();
    base.records.forEach((r,i)=>{const key=parsed.records[i]?.id;if(key){recordIds.set(key,r.id);wireIds.set(r.id,key);}});
    const {turnId}=await api<{turnId:string}>('assistant/message','POST',{path,schematic,text,selection:selection.map(id=>wireIds.get(id)??id),runId});
    known.current.add(turnId);setTurns(t=>({...t,[turnId]:{path,base,recordIds,question:text,answer:'',ops:[],done:false}}));
    early.current.get(turnId)?.forEach(message);
  }finally{early.current.clear();requesting.current=false;setSending(false);}}
  function chat(path:string){const list=Object.entries(turns).filter(([,t])=>t.path===path);
    const messages:Message[]=list.flatMap(([id,t])=>[{id,role:'You',text:t.question},...(t.answer?[{id,role:'Assistant' as const,text:t.answer}]:[])]);
    const active=list.filter(([,t])=>t.ops.length).at(-1);
    return {messages,pending:sending||Object.values(turns).some(t=>!t.done),proposal:active?.[1],clear:()=>{if(active)setTurns(all=>({...all,[active[0]]:{...all[active[0]]!,ops:[]}}));}};
  }
  return {workspace,resetPdk:()=>{setRunIds({});setTurns({});},refreshWorkspace,tools,account,connected,auth,refreshAccount,login:async(method:string)=>setAuth(await api('assistant/login','POST',{method})),runs,runIds,simulate,starting,
    stopRun:(id:string)=>api('simulate/'+encodeURIComponent(id)+'/stop','POST'),jobs,jobId,setJobId,tool,send,chat,stopChat:()=>api('assistant/stop','POST')};
}
