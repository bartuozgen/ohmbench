import { useEffect,useLayoutEffect,useMemo,useRef,useState } from 'react';
import type { WaveDataset } from './coreAdapter';
import { decimate,fmt,nearest } from './waves';
export function Waveform({data,names,setNames,skin}:{data?:WaveDataset;names:string[];setNames(n:string[]):void;skin:string}){
  const wrap=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const [size,setSize]=useState({w:1,h:1}),[range,setRange]=useState<[number,number]|null>(null),[log,setLog]=useState(false),[mode,setMode]=useState('Magnitude');
  const [cursors,setCursors]=useState<(number|null)[]>([null,null]),[active,setActive]=useState(0);
  const drag=useRef<{x:number;left:number;right:number;moved:boolean}|null>(null);
  useLayoutEffect(()=>{const el=wrap.current!;const ob=new ResizeObserver(()=>setSize({w:el.clientWidth,h:el.clientHeight}));ob.observe(el);return()=>ob.disconnect();},[]);
  useEffect(()=>{setRange(null);setCursors([null,null]);setLog(data?.complex??false);},[data]);
  const xs=data?.real[0];
  const domain=useMemo<[number,number]>(()=>{let min=Infinity,max=-Infinity;
    if(xs)for(const x of xs)if(Number.isFinite(x)&&(!log||x>0)){min=Math.min(min,x);max=Math.max(max,x);}
    return min===Infinity?[log?1:0,log?10:1]:[min,max>min?max:min+1];},[xs,log]);
  const [a,b]=range??domain;
  const project=(v:number)=>log?Math.log10(v):v,inv=(v:number)=>log?10**v:v;
  const left=project(a),span=project(b)-left,pad=62,rightPad=15,plotWidth=Math.max(1,size.w-pad-rightPad);
  const traces=useMemo(()=>names.flatMap(name=>{
    const index=data?.variables.findIndex(v=>v.name===name)??-1,real=data?.real[index],imag=data?.imag?.[index];
    if(!real)return [];
    const ys=!data?.complex||!imag?real:real.map((v,i)=>mode==='Phase'?Math.atan2(imag[i]!,v)*180/Math.PI:mode==='dB'?20*Math.log10(Math.hypot(v,imag[i]!)):Math.hypot(v,imag[i]!));
    return [{name,ys}];
  }),[data,names,mode]);
  const strips=useMemo(()=>traces.map(t=>({...t,points:xs?decimate(xs,t.ys,a,b,Math.ceil(plotWidth),log):[]})),[traces,xs,a,b,plotWidth,log]);
  useLayoutEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d');if(!ctx)return;
    const dpr=devicePixelRatio||1,w=size.w,h=size.h;
    el.width=Math.round(w*dpr);el.height=Math.round(h*dpr);ctx.scale(dpr,dpr);
    const style=getComputedStyle(el),col=(s:string)=>style.getPropertyValue('--s-'+s).trim();
    ctx.font='11px monospace';ctx.textBaseline='middle';const row=(h-22)/Math.max(1,strips.length);
    strips.forEach(({points,name},i)=>{
      const y0=i*row+10,y1=(i+1)*row-8;
      let lo=Infinity,hi=-Infinity;
      for(const p of points){lo=Math.min(lo,p.y);hi=Math.max(hi,p.y);}
      ctx.strokeStyle=col('grid');ctx.beginPath();
      for(let j=0;j<=4;j++){const x=pad+j*plotWidth/4;ctx.moveTo(x,y0);ctx.lineTo(x,y1);}
      ctx.moveTo(pad,y1);ctx.lineTo(w-rightPad,y1);ctx.stroke();
      ctx.fillStyle=col('t2');ctx.fillText(name,4,y0+5,55);
      ctx.fillText(fmt(lo),4,y1,55);ctx.fillText(fmt(hi),4,(y0+y1)/2,55);
      ctx.strokeStyle=col(i%2?'new':'ink');ctx.beginPath();points.forEach((p,j)=>{const x=pad+p.x*plotWidth,y=y1-(hi===lo?.5:(p.y-lo)/(hi-lo))*(y1-y0);if(j)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.stroke();
    });
    if(strips.length){ctx.fillStyle=col('t3');for(let i=0;i<=4;i++){ctx.textAlign=i===4?'right':i===0?'left':'center';ctx.fillText(fmt(inv(left+span*i/4)),pad+plotWidth*i/4,h-10);}
      ctx.textAlign='left';cursors.forEach((v,i)=>{if(v==null)return;const x=pad+(project(v)-left)/span*plotWidth;ctx.strokeStyle=col('mark');ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h-20);ctx.stroke();ctx.fillStyle=col('mark-t');ctx.fillText(i?'B':'A',x+3,8);});}
  },[strips,size,cursors,skin,log,left,span,plotWidth]);
  useEffect(()=>{const el=canvas.current!;const wheel=(e:WheelEvent)=>{if(!data)return;e.preventDefault();const frac=Math.max(0,Math.min(1,(e.clientX-el.getBoundingClientRect().left-pad)/plotWidth)),anchor=left+span*frac;
    const factor=Math.exp(Math.max(-2,Math.min(2,e.deltaY*.003)));const next=[inv(anchor+(left-anchor)*factor),inv(anchor+(left+span-anchor)*factor)];
    if(Number.isFinite(next[0]!+next[1]!)&&next[1]!>next[0]!)setRange([next[0]!,next[1]!]);};el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[data,left,span,log,plotWidth]);
  const indexes=useMemo(()=>cursors.map(v=>v==null||!xs?null:nearest(xs,v)),[cursors,xs]);
  return <><div className="wavecontrols">
    <select aria-label="Add waveform" disabled={!data} value="" onChange={e=>setNames([...new Set([...names,e.target.value])])}><option value="">Add signal…</option>{data?.variables.slice(1).map(v=><option key={v.name}>{v.name}</option>)}</select>
    {names.map(n=><button className="signal" key={n} title={'Remove '+n} onClick={()=>setNames(names.filter(v=>v!==n))}>{n} ×</button>)}
    {data?.complex&&<select aria-label="AC representation" value={mode} onChange={e=>setMode(e.target.value)}>{['Magnitude','dB','Phase'].map(s=><option key={s}>{s}</option>)}</select>}
    <label><input type="checkbox" checked={log} onChange={e=>{setLog(e.target.checked);setRange(null);}}/>Log X</label>
    <button className="btn" disabled={!data} onClick={()=>setRange(null)}>Fit</button>
    <button className="btn" disabled={!data} title="Click the plot to position this cursor" onClick={()=>setActive(1-active)}>Cursor {active?'B':'A'}</button>
  </div><div className="wavearea" ref={wrap}><canvas className="surface" aria-label="Waveform strips" data-testid="waveform-canvas" tabIndex={0} ref={canvas} onKeyDown={e=>{
      if(!xs||!xs.length||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();
      const current=indexes[active]??nearest(xs,(a+b)/2),step=e.shiftKey?10:1;
      const next=Math.max(0,Math.min(xs.length-1,current+(e.key==='ArrowLeft'?-step:step)));
      setCursors(c=>c.map((v,i)=>i===active?xs[next]!:v));
    }}
    onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,left,right:left+span,moved:false};}}
    onPointerMove={e=>{const d=drag.current;if(!d||!data)return;const dx=(d.x-e.clientX)/plotWidth*(d.right-d.left);if(Math.abs(d.x-e.clientX)>2)d.moved=true;if(d.moved)setRange([inv(d.left+dx),inv(d.right+dx)]);}}
    onPointerUp={e=>{if(data&&drag.current&&!drag.current.moved){const f=(e.clientX-e.currentTarget.getBoundingClientRect().left-pad)/plotWidth;setCursors(c=>c.map((v,i)=>i===active?inv(left+span*f):v));setActive(1-active);}drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}/>
    {!strips.length&&<div className="waveempty">{data?'Select a signal or click a schematic net.':'Run a simulation to inspect waveforms.'}</div>}</div>
    {data&&<div className="readout mono">{data.variables[0]?.name} · A {fmt(cursors[0]??undefined)} · B {fmt(cursors[1]??undefined)} · Δ {fmt(cursors[0]!=null&&cursors[1]!=null?cursors[1]-cursors[0]:undefined)} {data.variables[0]?.unit}{traces.map(t=><span key={t.name}> · {t.name} Δ {fmt(indexes[0]!=null&&indexes[1]!=null?t.ys[indexes[1]]!-t.ys[indexes[0]]!:undefined)}</span>)}</div>}</>;
}
