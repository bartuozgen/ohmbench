import {useEffect,useRef,useState} from 'react';
import type {Account} from './api';
export interface Message {role:'You'|'Assistant';text:string;id:string;commands?:{text:string;error?:string}[];seconds?:number}
interface Props {account?:Account|null;messages:Message[];pending:boolean;connected:boolean;path:string;mentions:string[];selected:string[];marks:number;clearMarks():void;
  send(text:string):void;stop():void;login(method:'device'|'browser'):void;refresh():void;auth?:{authUrl?:string;verificationUrl?:string;userCode?:string};
  changes:number;accept():void;discard():void;stale:boolean;
  careful:boolean;setCareful(on:boolean):void;review:boolean;setReview(on:boolean):void;}
export function Assistant(p:Props){
  const [text,set]=useState('');
  const log=useRef<HTMLDivElement>(null),latest=p.messages.at(-1);
  useEffect(()=>{const box=log.current?.parentElement;if(box)box.scrollTop=box.scrollHeight;},[p.messages.length,latest?.text,latest?.commands?.length,p.changes]);
  const submit=()=>{if(text.trim()&&p.path&&p.connected&&!p.pending){p.send(text.trim());set('');}};
  const match=/(?:^|\s)@([^\s]*)$/.exec(text);
  return <div className="rpanel"><div className="cset"><div className="accounthead"><b>ChatGPT</b><span className="hint">via Codex</span><div className="spacer"/><button className="btn link" onClick={p.refresh}>Refresh</button></div>
    <div className="accountmeta" role="status">{p.account===undefined?'Loading account…':p.account?.signedIn?[p.account.email?.match(/^([^@])[^@]*(@[^@]+)$/)?.slice(1).join('•••'),p.account.plan].filter(Boolean).join(' · ')||'Signed in':p.account?.error??(p.account?.available?'Sign in to discuss this schematic.':'Account unavailable')}</div>
    {p.account?.usedPercent!=null&&<div className="hint">{p.account.usedPercent}% used {p.account.resetsAt!=null&&'· resets '+new Date(p.account.resetsAt*(p.account.resetsAt<1e12?1000:1)).toLocaleString()}</div>}
    {!p.account?.signedIn&&<div className="actions"><button className="btn" disabled={!p.account?.available} onClick={()=>p.login('browser')}>Browser sign-in</button><button className="btn" disabled={!p.account?.available} onClick={()=>p.login('device')}>Device code</button></div>}
    {p.auth&&<div>{p.auth.userCode&&<code>{p.auth.userCode} </code>}{(()=>{const url=p.auth?.verificationUrl??p.auth?.authUrl;return url&&/^https?:\/\//i.test(url)?<a href={url} target="_blank" rel="noreferrer">Continue sign-in ↗</a>:null;})()}</div>}</div>
    <div className="msgs"><div className="in" ref={log} role="log" aria-live="polite">{p.messages.map((m,i)=><article key={m.id+i}><div className="who"><b className={m.role==='You'?'u':'a'}>{m.role}</b>{m.seconds!==undefined&&<span className="hint">{m.seconds<0.1?'instant':m.seconds.toFixed(1)+' s'}</span>}</div>
      {m.commands?.map((c,n)=><div key={n} className={'edit'+(c.error?' failed':'')} title={c.error}><code>{c.text}</code>{c.error&&<span>{c.error}</span>}</div>)}
      <div className="say">{m.text||(m.role==='Assistant'&&!m.commands?.length?'…':'')}</div></article>)}
    {p.changes>0&&<div className="card" data-testid="proposal"><div className="b"><b>Proposed schematic changes</b></div><div className="f">{p.stale?'Document changed since this proposal':p.changes+(p.changes===1?' edit':' edits')+' · Compare with B'}</div><div className="b"><button className="btn primary" disabled={p.stale} onClick={p.accept}>Accept</button><button className="btn" onClick={p.discard}>Discard</button></div></div>}</div></div>
    <form className="composer" onSubmit={e=>{e.preventDefault();submit();}}>
    {(p.selected.length>0||p.marks>0)&&<div className="chips">{p.selected.map(s=><span className="chip" key={s}>{s}</span>)}{p.marks>0&&<button type="button" className="chip" onClick={p.clearMarks}>{p.marks} markup strokes ×</button>}</div>}
    <textarea data-testid="chat-input" rows={3} aria-label="Message assistant" placeholder="RD1 10k · add 1p from out to ground · why is the gain low?" value={text} onChange={e=>set(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit();}}}/>
    {match&&<div className="suggestions">{p.mentions.filter(n=>n.toLowerCase().includes(match[1]!.toLowerCase())).slice(0,10).map(n=><button className="btn" key={n} type="button" onClick={()=>set(text.slice(0,text.lastIndexOf('@'))+'@'+n+' ')}>{n}</button>)}</div>}
    <div className="actions"><label className="hint"><input type="checkbox" checked={p.careful} onChange={e=>p.setCareful(e.target.checked)}/> Think longer</label><label className="hint"><input type="checkbox" data-testid="review-edits" checked={p.review} onChange={e=>p.setReview(e.target.checked)}/> Review edits first</label><div className="spacer"/>{p.pending?<button type="button" className="btn" onClick={p.stop}>Stop</button>:<button className="btn primary" data-testid="send-message" disabled={!p.connected||!p.path||!text.trim()}>Send ↗</button>}</div></form></div>;
}
