import type { EditOp, Diagnostic } from './coreAdapter';
export interface Workspace {pdks?:string[];initialFile?:string;root:string;files:{path:string;kind:'sch'|'sym'|'other';mtime:number}[];libraryPaths:string[];pdk:string|null}
export interface Account {available:boolean;signedIn:boolean;email:string|null;plan:string|null;usedPercent:number|null;resetsAt:number|null;error:string|null}
export interface Tool {id:string;label:string;available:boolean;path:string|null;actions:string[]}
export interface OpData {devices:Record<string,Record<string,number>>;nodes:Record<string,number>}
export interface Netlist {text:string;file:string;diagnostics:Diagnostic[]}
export type Event =
 | {type:'sim.log';runId:string;line:string}
 | {type:'sim.done';runId:string;exitCode:number;raws:string[];measures:Record<string,number>;error?:string;warning?:string}
 | {type:'tool.log';jobId:string;line:string}
 | {type:'tool.done';jobId:string;exitCode:number;summary:string}
 | {type:'assistant.delta';turnId:string;text:string}
 | {type:'assistant.edit';turnId:string;command:string;error?:string;ops:EditOp[]}
 | {type:'assistant.done';turnId:string;ops:EditOp[];simulate?:boolean;error?:string}
 | {type:'assistant.account'} | {type:'file.changed';path:string;mtime:number}
 | {type:'remote.command';id:string;command:string[]};
export class ApiError extends Error { constructor(public status:number,message:string){super(message);} }
function sessionToken(){const query=new URLSearchParams(location.search);
return query.get('token')??new URLSearchParams(location.hash.slice(1)).get('token')??document.querySelector<HTMLMetaElement>('meta[name="ohmbench-token"]')?.content??'';}
async function request(path:string,method='GET',body?:unknown) {
  const response=await fetch('/api/'+path,{method,headers:{'x-ohmbench-token':sessionToken(),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
  if(!response.ok){const message=await response.text();let detail=message;try{const obj=JSON.parse(message);detail=obj.error||obj.message||message;}catch{}throw new ApiError(response.status,String(detail).slice(0,500)||response.statusText);}
  return response;
}
export async function api<T>(path:string,method='GET',body?:unknown):Promise<T>{return (await request(path,method,body)).json();}
export async function raw(id:string){return (await request('simulate/'+encodeURIComponent(id)+'/raw')).arrayBuffer();}
export function listen(onEvent:(e:Event)=>void,onStatus:(open:boolean)=>void,command:(args:string[])=>Promise<string>){
  let ws:WebSocket,closed=false,timer:number,backoff=500;
  function open(){const url=new URL('/ws',location.href);url.protocol=location.protocol==='https:'?'wss:':'ws:';url.searchParams.set('token',sessionToken());ws=new WebSocket(url);
    ws.onopen=()=>{backoff=500;onStatus(true);};
    ws.onmessage=e=>{try{const msg=JSON.parse(e.data);if(msg.type==='remote.command'){
      const client=ws,reply=(value:object)=>{if(client.readyState===WebSocket.OPEN)client.send(JSON.stringify({type:'remote.result',id:msg.id,...value}));};
      command(msg.command).then(result=>reply({result}),error=>reply({error:String(error)}));
    }else if(typeof msg.type==='string')onEvent(msg);}catch{}};
    ws.onclose=()=>{if(closed)return;onStatus(false);timer=window.setTimeout(open,backoff);backoff=Math.min(8000,backoff*2);};
  }open();return()=>{closed=true;clearTimeout(timer);ws.close();};
}
