import { useEffect,useLayoutEffect,useMemo,useRef,useState } from 'react';
import type { WaveDataset } from './coreAdapter';
import { axisTicks,axisUnit,decimate,drawTrace,fmt,formatEngineering,nearest,paddedRange } from './waves';
export function Waveform({data,names,setNames,skin}:{data?:WaveDataset;names:string[];setNames(n:string[]):void;skin:string}){
  const wrap=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const [size,setSize]=useState({w:1,h:1}),[range,setRange]=useState<[number,number]|null>(null),[log,setLog]=useState(false),[mode,setMode]=useState('dB');
  const [cursors,setCursors]=useState<(number|null)[]>([null,null]),[active,setActive]=useState(0);
  const drag=useRef<{x:number;left:number;right:number;moved:boolean}|null>(null);
  useLayoutEffect(()=>{const el=wrap.current!;const ob=new ResizeObserver(()=>setSize({w:el.clientWidth,h:el.clientHeight}));ob.observe(el);return()=>ob.disconnect();},[]);
  useEffect(()=>{setRange(null);setCursors([null,null]);setLog(data?.complex??false);},[data]);
  const xs=data?.real[0];
  const domain=useMemo<[number,number]>(()=>{let min=Infinity,max=-Infinity;
    if(xs)for(const x of xs)if(Number.isFinite(x)&&(!log||x>0)){min=Math.min(min,x);max=Math.max(max,x);}
    return paddedRange(min,max,log);},[xs,log]);
  const [a,b]=range??domain;
  const project=(v:number)=>log?Math.log10(v):v,inv=(v:number)=>log?10**v:v;
  const left=project(a),span=project(b)-left,pad=62,rightPad=15,plotWidth=Math.max(1,size.w-pad-rightPad);
  const xUnit=axisUnit(data?.variables[0]?.unit);
  const traces=useMemo(()=>names.flatMap(name=>{
    const index=data?.variables.findIndex(v=>v.name===name)??-1,real=data?.real[index],imag=data?.imag?.[index];
    if(!real)return [];
    const ys=!data?.complex||!imag?real:real.map((v,i)=>mode==='Phase'?Math.atan2(imag[i]!,v)*180/Math.PI:mode==='dB'?20*Math.log10(Math.hypot(v,imag[i]!)):Math.hypot(v,imag[i]!));
    const unit=data?.complex&&mode!=='Magnitude'?(mode==='Phase'?'°':'dB'):axisUnit(data?.variables[index]?.unit);
    return [{name,ys,unit}];
  }),[data,names,mode]);
  const strips=useMemo(()=>traces.map(t=>({...t,points:xs?decimate(xs,t.ys,a,b,Math.ceil(plotWidth),log):[]})),[traces,xs,a,b,plotWidth,log]);
  useLayoutEffect(()=>{
    const el=canvas.current!,ctx=el.getContext('2d');if(!ctx)return;
    const dpr=devicePixelRatio||1,w=size.w,h=size.h;
    el.width=Math.round(w*dpr);el.height=Math.round(h*dpr);ctx.scale(dpr,dpr);
    const style=getComputedStyle(el),col=(s:string)=>style.getPropertyValue('--s-'+s).trim();
    const row=(h-24)/Math.max(1,strips.length);
    if(row<20||!strips.length)return;
    ctx.font='11px monospace';ctx.textBaseline='middle';
    const intervals=Math.max(1,Math.floor(plotWidth/85));
    const axis=axisTicks(a,b,intervals,log);
    const ticks=(axis.length?axis:axisTicks(a,b,intervals)).map(value=>({
      x:pad+(project(value)-left)/span*plotWidth,label:formatEngineering(value,xUnit,10)
    }));
    strips.forEach(({points,unit},i)=>{
      const y0=i*row+8,y1=(i+1)*row-8;
      let min=Infinity,max=-Infinity;
      for(const p of points){min=Math.min(min,p.y);max=Math.max(max,p.y);}
      const [lo,hi]=paddedRange(min,max);
      const ordinate=(y:number)=>y1-(y-lo)/(hi-lo)*(y1-y0);
      ctx.strokeStyle=col('grid');ctx.beginPath();
      for(const {x} of ticks){ctx.moveTo(x,y0);ctx.lineTo(x,y1);}
      ctx.textAlign='right';ctx.fillStyle=col('t2');
      if(points.length){
        for(const tick of axisTicks(lo,hi,Math.max(1,Math.floor((y1-y0)/25)))){
          const y=ordinate(tick);
          ctx.moveTo(pad,y);ctx.lineTo(w-rightPad,y);
          ctx.fillText(formatEngineering(tick,unit,10),pad-6,y,pad-10);
        }
      }
      ctx.moveTo(pad,y0);ctx.lineTo(pad,y1);ctx.lineTo(w-rightPad,y1);ctx.stroke();

      ctx.strokeStyle=ctx.fillStyle=col(i%2?'new':'ink');
      drawTrace(ctx,points,pad,plotWidth,ordinate);
    });
    ctx.fillStyle=col('t3');ctx.textAlign='left';
    let labelRight=0;
    for(const {x,label} of ticks){
      const width=ctx.measureText(label).width;
      const start=Math.max(0,Math.min(w-width,x-width/2));
      if(start<labelRight)continue;
      ctx.fillText(label,start,h-12);
      labelRight=start+width+8;
    }
    cursors.forEach((v,i)=>{
      if(v==null)return;
      const x=pad+(project(v)-left)/span*plotWidth;
      ctx.strokeStyle=col('mark');ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h-24);ctx.stroke();
      ctx.fillStyle=col('mark-t');ctx.fillText(i?'B':'A',x+3,8);
    });
  },[strips,size,cursors,skin,log,a,b,left,span,plotWidth,xUnit]);
  useEffect(()=>{const el=canvas.current!;const wheel=(e:WheelEvent)=>{if(!data)return;e.preventDefault();const frac=Math.max(0,Math.min(1,(e.clientX-el.getBoundingClientRect().left-pad)/plotWidth)),anchor=left+span*frac;
    const factor=Math.exp(Math.max(-2,Math.min(2,e.deltaY*.003)));const next=[inv(anchor+(left-anchor)*factor),inv(anchor+(left+span-anchor)*factor)];
    if(Number.isFinite(next[0]!+next[1]!)&&next[1]!>next[0]!)setRange([next[0]!,next[1]!]);};el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[data,left,span,log,plotWidth]);
  const indexes=useMemo(()=>cursors.map(v=>v==null||!xs?null:nearest(xs,v)),[cursors,xs]);
  return <><div className="wavecontrols">
    <select aria-label="Add waveform" disabled={!data} value="" onChange={e=>setNames([...new Set([...names,e.target.value])])}><option value="">Add signal…</option>{data?.variables.slice(1).map(v=><option key={v.name}>{v.name}</option>)}</select>
    <div className="wavelegend" role="group" aria-label="Trace legend">{traces.map(({name},i)=><button className="signal" key={name} title={'Remove '+name} onClick={()=>setNames(names.filter(v=>v!==name))}><span aria-hidden="true" className="trace-swatch" style={{background:i%2?'var(--s-new)':'var(--s-ink)'}}/>{name} ×</button>)}</div>
    {data?.complex&&<select aria-label="AC representation" value={mode} onChange={e=>setMode(e.target.value)}>{['Magnitude','dB','Phase'].map(s=><option key={s}>{s}</option>)}</select>}
    <label><input type="checkbox" checked={log} onChange={e=>{setLog(e.target.checked);setRange(null);}}/>Log X</label>
    <button className="btn" disabled={!data} onClick={()=>setRange(null)}>Fit</button>
    <button className="btn" disabled={!data} title="Click the plot to position this cursor" onClick={()=>setActive(1-active)}>Cursor {active?'B':'A'}</button>
  </div><div className="wavearea"><div className="waveplot" style={{minHeight:strips.length?strips.length*54+24:undefined}} ref={wrap}><canvas className="surface" aria-label="Waveform strips" data-testid="waveform-canvas" tabIndex={0} ref={canvas} onKeyDown={e=>{
      if(!xs||!xs.length||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();
      const current=indexes[active]??nearest(xs,(a+b)/2),step=e.shiftKey?10:1;
      const next=Math.max(0,Math.min(xs.length-1,current+(e.key==='ArrowLeft'?-step:step)));
      setCursors(c=>c.map((v,i)=>i===active?xs[next]!:v));
    }}
    onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current={x:e.clientX,left,right:left+span,moved:false};}}
    onPointerMove={e=>{const d=drag.current;if(!d||!data)return;const dx=(d.x-e.clientX)/plotWidth*(d.right-d.left);if(Math.abs(d.x-e.clientX)>2)d.moved=true;if(d.moved)setRange([inv(d.left+dx),inv(d.right+dx)]);}}
    onPointerUp={e=>{if(data&&drag.current&&!drag.current.moved){const f=(e.clientX-e.currentTarget.getBoundingClientRect().left-pad)/plotWidth;setCursors(c=>c.map((v,i)=>i===active?inv(left+span*f):v));setActive(1-active);}drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}/>
    {!strips.length&&<div className="waveempty">{data?'Select a signal or click a schematic net.':'Run a simulation to inspect waveforms.'}</div>}</div></div>
    {data&&<div className="readout mono">{data.variables[0]?.name} · A {fmt(cursors[0]??undefined,xUnit)} · B {fmt(cursors[1]??undefined,xUnit)} · Δ {fmt(cursors[0]!=null&&cursors[1]!=null?cursors[1]-cursors[0]:undefined,xUnit)}{traces.map(t=><span key={t.name}> · {t.name} Δ {fmt(indexes[0]!=null&&indexes[1]!=null?t.ys[indexes[1]]!-t.ys[indexes[0]]!:undefined,t.unit)}</span>)}</div>}</>;
}
