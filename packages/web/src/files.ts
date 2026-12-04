import { useState,useRef,useEffect } from 'react';
import {api,ApiError} from './api';
import {parseSch,writeSch,type SchDocument} from './coreAdapter';
export interface FileState {path:string;doc:SchDocument;saved:SchDocument|null;mtime:number|null;past:SchDocument[];future:SchDocument[]}
export function useFiles(report:(s:string)=>void) {
  const [files,setFiles]=useState<FileState[]>([]),state=useRef(files),[path,select]=useState(''),intent=useRef(0),busy=useRef(new Set<string>());
  const [conflict,setConflict]=useState<string|null>(null);
  function put(f:FileState) {const exists=state.current.some(x=>x.path===f.path);state.current=exists?state.current.map(x=>x.path===f.path?f:x):[...state.current,f];setFiles(state.current);}
  const get=(key:string)=>state.current.find(f=>f.path===key);
  const read=(key:string)=>api<{text:string;mtime:number}>('file?path='+encodeURIComponent(key));
  async function open(key:string){const req=++intent.current;if(!get(key)){const data=await read(key);const doc=parseSch(data.text);if(!get(key))put({path:key,doc,saved:doc,mtime:data.mtime,past:[],future:[]});}if(req===intent.current)select(key);}
  function create(key:string,doc:SchDocument){if(get(key))throw Error('This file is already open.');++intent.current;put({path:key,doc,saved:null,mtime:null,past:[],future:[]});select(key);}
  function commit(doc:SchDocument,key=path){const f=get(key);if(f&&f.doc!==doc)put({...f,doc,past:[...f.past.slice(-99),f.doc],future:[]});}
  function history(forward:boolean){const f=get(path);if(!f)return;const stack=forward?f.future:f.past,doc=stack.at(-1);if(doc)put({...f,doc,past:forward?[...f.past,f.doc]:stack.slice(0,-1),future:forward?stack.slice(0,-1):[...f.future,f.doc]});}
  async function save(key=path,mtime?:number|null){
    const f=get(key);if(!f||busy.current.has(key))return;
    busy.current.add(key);
    try{const result=await api<{mtime:number}>('file','PUT',{path:key,text:writeSch(f.doc),baseMtime:mtime===undefined?f.mtime:mtime});
      const current=get(key);if(current)put({...current,saved:f.doc,mtime:result.mtime});report('Saved '+key);setConflict(null);
    }catch(e){if(e instanceof ApiError&&e.status===409)setConflict(key);else throw e;}finally{busy.current.delete(key);}
  }
  async function resolve(action:'reload'|'overwrite'){
    if(!conflict)return;const key=conflict, current=get(key);if(!current)return;
    const data=await read(key);if(get(key)!==current)return;
    if(action==='overwrite')await save(key,data.mtime);
    else{const doc=parseSch(data.text);put({...current,doc,saved:doc,mtime:data.mtime,past:[],future:[]});setConflict(null);}
  }
  function close(key:string){const f=get(key);if(!f||busy.current.has(key))return;if(f.doc!==f.saved&&!confirm('Discard unsaved changes to '+key+'?'))return;
    ++intent.current;state.current=state.current.filter(x=>x.path!==key);setFiles(state.current);if(key===path)select(state.current.at(-1)?.path??'');}
  useEffect(()=>{const guard=(e:BeforeUnloadEvent)=>{if(state.current.some(f=>f.doc!==f.saved)){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',guard);return()=>window.removeEventListener('beforeunload',guard);},[]);
  return {files,path,file:get(path),get,open,create,commit,history,save,close,conflict,setConflict,resolve};
}
