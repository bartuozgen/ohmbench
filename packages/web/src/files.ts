import { useState,useRef,useEffect } from 'react';
import {api,ApiError} from './api';
import {parseSch,writeSch,type SchDocument} from './coreAdapter';
interface Version {mtime:number|null;revision?:string}
interface DiskFile extends Version {text:string;mtime:number}
interface Conflict {path:string;disk:DiskFile|null}
export interface FileState extends Version {path:string;doc:SchDocument;saved:SchDocument|null;past:SchDocument[];future:SchDocument[]}
export function stepHistory(f:FileState,forward:boolean):FileState {
  const stack=forward?f.future:f.past;
  const doc=stack.at(-1);
  if(!doc)return f;
  return {...f,doc,past:forward?[...f.past,f.doc]:stack.slice(0,-1),
    future:forward?stack.slice(0,-1):[...f.future,f.doc]};
}
export function useFiles(report:(s:string)=>void) {
  const [files,setFiles]=useState<FileState[]>([]),state=useRef(files),[path,select]=useState(''),intent=useRef(0),busy=useRef(new Set<string>());
  const [conflict,setConflict]=useState<Conflict|null>(null);
  function put(f:FileState) {const exists=state.current.some(x=>x.path===f.path);state.current=exists?state.current.map(x=>x.path===f.path?f:x):[...state.current,f];setFiles(state.current);}
  const get=(key:string)=>state.current.find(f=>f.path===key);
  const read=(key:string)=>api<DiskFile>('file?path='+encodeURIComponent(key));
  const readDisk=(key:string)=>read(key).catch(error=>{
    if(error instanceof ApiError&&error.status===404)return null;
    throw error;
  });
  async function open(key:string){const req=++intent.current;if(!get(key)){const {text,mtime,revision}=await read(key);const doc=parseSch(text);if(!get(key))put({path:key,doc,saved:doc,mtime,revision,past:[],future:[]});}if(req===intent.current)select(key);}
  function create(key:string,doc:SchDocument){if(get(key))throw Error('This file is already open.');++intent.current;put({path:key,doc,saved:null,mtime:null,past:[],future:[]});select(key);}
  function commit(doc:SchDocument,key=path){const f=get(key);if(f&&f.doc!==doc)put({...f,doc,past:[...f.past.slice(-99),f.doc],future:[]});}
  function history(forward:boolean){
    const current=get(path);if(!current)return;
    const next=stepHistory(current,forward);if(next!==current)put(next);
  }
  async function save(key=path,base?:Version){
    const f=get(key);if(!f||busy.current.has(key))return;
    busy.current.add(key);
    try{
      const {mtime,revision}=base??f;
      const result=await api<Version>('file','PUT',{path:key,text:writeSch(f.doc),baseMtime:mtime,baseRevision:revision});
      const current=get(key);if(current)put({...current,saved:f.doc,mtime:result.mtime,revision:result.revision});
      report('Saved '+key);setConflict(previous=>previous?.path===key?null:previous);
    }catch(e){
      if(!(e instanceof ApiError)||e.status!==409)throw e;
      setConflict({path:key,disk:await readDisk(key)});
    }finally{busy.current.delete(key);}
  }
  async function resolve(action:'reload'|'overwrite'){
    if(!conflict)return;
    const {path:key,disk}=conflict,current=get(key);
    if(!current||busy.current.has(key))return;
    if(action==='overwrite')await save(key,disk??{mtime:null});
    else if(disk){
      const latest=await readDisk(key);
      if(get(key)!==current||busy.current.has(key))return;
      if(latest){
        const doc=parseSch(latest.text);
        put({...current,doc,saved:doc,mtime:latest.mtime,revision:latest.revision,past:[],future:[]});
        setConflict(previous=>previous===conflict?null:previous);
      }else setConflict(previous=>previous===conflict?{path:key,disk:null}:previous);
    }
  }
  function close(key:string){const f=get(key);if(!f||busy.current.has(key))return;if(f.doc!==f.saved&&!confirm('Discard unsaved changes to '+key+'?'))return;
    setConflict(previous=>previous?.path===key?null:previous);
    ++intent.current;state.current=state.current.filter(x=>x.path!==key);setFiles(state.current);if(key===path)select(state.current.at(-1)?.path??'');}
  useEffect(()=>{const guard=(e:BeforeUnloadEvent)=>{if(state.current.some(f=>f.doc!==f.saved)){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[]);
  return {files,path,file:get(path),get,open,create,commit,history,save,close,conflict,setConflict,resolve};
}
