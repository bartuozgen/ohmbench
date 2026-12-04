import { useEffect,useLayoutEffect,useMemo,useRef,useState } from 'react';
import type { WaveDataset } from './coreAdapter';
const traceColours=['#62ea7c','#ff85d2','#72d8ff','#ffc56b','#c19aff','#f5f1a2'];
import { axisTicks,axisUnit,decimate,drawTrace,fmt,formatEngineering,horizontalTickLabels,nearest,paddedRange } from './waves';
export function Waveform({data,names,setNames,skin}:{data?:WaveDataset;names:string[];setNames(n:string[]):void;skin:string}){
  const wrap=useRef<HTMLDivElement>(null),canvas=useRef<HTMLCanvasElement>(null);
  const [size,setSize]=useState({w:1,h:1}),[range,setRange]=useState<[number,number]|null>(null),[log,setLog]=useState(false),[logY,setLogY]=useState(false),[mode,setMode]=useState('dB');
  const [cursors,setCursors]=useState<(number|null)[]>([null,null]),[active,setActive]=useState(0);
  const [hover,setHover]=useState<{x:number;y:number}|null>(null),[box,setBox]=useState<[number,number]|null>(null);
  const drag=useRef<number|null>(null);
  useLayoutEffect(()=>{const el=wrap.current!;const ob=new ResizeObserver(()=>setSize({w:el.clientWidth,h:el.clientHeight}));ob.observe(el);return()=>ob.disconnect();},[]);
  useEffect(()=>{setRange(null);setCursors([null,null]);setLog(data?.complex??false);setLogY(false);setHover(null);setBox(null);},[data]);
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
  const strips=useMemo(()=>{
    const groups=new Map<string,{name:string;color:string;points:ReturnType<typeof decimate>}[]>();
    traces.forEach((t,i)=>{
      const ys=logY?t.ys.map(y=>y>0?y:NaN):t.ys;
      const points=xs?decimate(xs,ys,a,b,Math.ceil(plotWidth),log):[];
      const group=groups.get(t.unit)??[];
      group.push({name:t.name,color:traceColours[i%traceColours.length]!,points});
      groups.set(t.unit,group);
    });
    return [...groups].map(([unit,traces])=>({unit,traces}));
  },[traces,xs,a,b,plotWidth,log,logY]);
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
    strips.forEach(({traces,unit},i)=>{
      const y0=i*row+8,y1=(i+1)*row-8;
      let min=Infinity,max=-Infinity;
      for(const {points} of traces)for(const p of points){min=Math.min(min,p.y);max=Math.max(max,p.y);}
      const [lo,hi]=paddedRange(min,max,logY);
      const projectY=(y:number)=>logY?Math.log10(y):y;
      const low=projectY(lo),high=projectY(hi);
      const ordinate=(y:number)=>y1-(projectY(y)-low)/(high-low)*(y1-y0);
      ctx.strokeStyle=col('grid');ctx.beginPath();
      for(const {x} of ticks){ctx.moveTo(x,y0);ctx.lineTo(x,y1);}
      ctx.textAlign='right';ctx.fillStyle=col('t2');
      if(Number.isFinite(min)){
        for(const tick of axisTicks(lo,hi,Math.max(1,Math.floor((y1-y0)/25)),logY)){
          const y=ordinate(tick);
          ctx.moveTo(pad,y);ctx.lineTo(w-rightPad,y);
          ctx.fillText(formatEngineering(tick,unit,10),pad-6,y,pad-10);
        }
      }
      ctx.moveTo(pad,y0);ctx.lineTo(pad,y1);ctx.lineTo(w-rightPad,y1);ctx.stroke();

      for(const {points,color} of traces){
        ctx.strokeStyle=ctx.fillStyle=color;
        drawTrace(ctx,points,pad,plotWidth,ordinate);
      }
    });
    ctx.fillStyle=col('t3');ctx.textAlign='left';
    for(const {left,label,length} of horizontalTickLabels(ticks,w,label=>ctx.measureText(label).width))
      ctx.fillText(label,left,h-12,length);
    if(box){
      ctx.fillStyle='#9bd6ff22';ctx.fillRect(Math.min(...box),0,Math.abs(box[1]-box[0]),h-24);
    }
    if(hover&&hover.x>=pad&&hover.x<=pad+plotWidth&&hover.y<h-24){
      ctx.strokeStyle='#b5c8d5';ctx.setLineDash([3,4]);ctx.beginPath();
      ctx.moveTo(hover.x,0);ctx.lineTo(hover.x,h-24);ctx.moveTo(pad,hover.y);ctx.lineTo(pad+plotWidth,hover.y);
      ctx.stroke();ctx.setLineDash([]);
    }
    cursors.forEach((v,i)=>{
      if(v==null)return;
      const x=pad+(project(v)-left)/span*plotWidth;
      if(x<pad||x>pad+plotWidth||!Number.isFinite(x))return;
      ctx.strokeStyle=col('mark');ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h-24);ctx.stroke();
      ctx.fillStyle=col('mark-t');ctx.fillText(i?'B':'A',x+3,8);
    });
  },[strips,size,cursors,skin,log,logY,a,b,left,span,plotWidth,xUnit,hover,box]);
  useEffect(()=>{const el=canvas.current!;const wheel=(e:WheelEvent)=>{if(!data)return;e.preventDefault();const frac=Math.max(0,Math.min(1,(e.clientX-el.getBoundingClientRect().left-pad)/plotWidth)),anchor=left+span*frac;
    const factor=Math.exp(Math.max(-2,Math.min(2,e.deltaY*.003)));const next=[inv(anchor+(left-anchor)*factor),inv(anchor+(left+span-anchor)*factor)];
    if(Number.isFinite(next[0]!+next[1]!)&&next[1]!>next[0]!)setRange([next[0]!,next[1]!]);};el.addEventListener('wheel',wheel,{passive:false});return()=>el.removeEventListener('wheel',wheel);},[data,left,span,log,plotWidth]);
  const indexes=useMemo(()=>cursors.map(v=>v==null||!xs?null:nearest(xs,v)),[cursors,xs]);
  const axisAt=(px:number)=>inv(left+span*(Math.max(pad,Math.min(pad+plotWidth,px))-pad)/plotWidth);
  const hoverIndex=hover&&xs?.length?nearest(xs,axisAt(hover.x)):undefined;
  return <><div className="wavecontrols">
    <select aria-label="Add waveform" disabled={!data} value="" onChange={e=>setNames([...new Set([...names,e.target.value])])}><option value="">Add signal…</option>{data?.variables.slice(1).map(v=><option key={v.name}>{v.name}</option>)}</select>
    <div className="wavelegend" role="group" aria-label="Trace legend">{traces.map(({name},i)=><button className="signal" key={name} title={'Remove '+name} onClick={()=>setNames(names.filter(v=>v!==name))}><span aria-hidden="true" className="trace-swatch" style={{background:traceColours[i%traceColours.length]}}/>{name} ×</button>)}</div>
    {data?.complex&&<select aria-label="AC representation" value={mode} onChange={e=>setMode(e.target.value)}>{['Magnitude','dB','Phase'].map(s=><option key={s}>{s}</option>)}</select>}
    <label><input type="checkbox" checked={log} onChange={e=>{setLog(e.target.checked);setRange(null);}}/>Log X</label>
    <label><input type="checkbox" checked={logY} onChange={e=>setLogY(e.target.checked)}/>Log Y</label>
    <button className="btn" disabled={!data} onClick={()=>setRange(null)}>Fit</button>
    <button className="btn" disabled={!data} title="Click the plot to position this cursor" onClick={()=>setActive(1-active)}>Cursor {active?'B':'A'}</button>
  </div><div className="wavearea"><div className="waveplot" style={{minHeight:strips.length?strips.length*54+24:undefined}} ref={wrap}><canvas className="surface" aria-label="Waveform strips" data-testid="waveform-canvas" tabIndex={0} ref={canvas} onKeyDown={e=>{
      if(!xs||!xs.length||!['ArrowLeft','ArrowRight'].includes(e.key))return;
      e.preventDefault();
      const current=indexes[active]??nearest(xs,(a+b)/2),step=e.shiftKey?10:1;
      const next=Math.max(0,Math.min(xs.length-1,current+(e.key==='ArrowLeft'?-step:step)));
      setCursors(c=>c.map((v,i)=>i===active?xs[next]!:v));
    }}
    onPointerDown={e=>{
      if(e.button!==0||!data)return;
      e.currentTarget.setPointerCapture(e.pointerId);drag.current=e.clientX-e.currentTarget.getBoundingClientRect().left;
    }}
    onPointerMove={e=>{
      const r=e.currentTarget.getBoundingClientRect(),x=Math.max(pad,Math.min(pad+plotWidth,e.clientX-r.left));
      setHover({x,y:e.clientY-r.top});
      if(drag.current!==null&&Math.abs(x-drag.current)>4)setBox([drag.current,x]);
    }}
    onPointerUp={e=>{
      if(data&&drag.current!==null){
        const x=e.clientX-e.currentTarget.getBoundingClientRect().left;
        if(Math.abs(x-drag.current)>4){
          const first=axisAt(Math.min(x,drag.current)),last=axisAt(Math.max(x,drag.current));
          if(first<last)setRange([first,last]);
        }else{
          const value=axisAt(x);
          setCursors(c=>c.map((v,i)=>i===active?value:v));setActive(1-active);
        }
      }
      drag.current=null;setBox(null);
    }}
    onLostPointerCapture={()=>{drag.current=null;setBox(null);}} onPointerLeave={()=>setHover(null)} onDoubleClick={()=>setRange(null)}/>
    {strips.length>0&&traces.every(t=>!t.ys.some(y=>Number.isFinite(y)))&&<div className="waveempty">{traces.map(t=>t.name).join(', ')}: zero at every point, so there is nothing to show in dB. Check the operating point.</div>}
    {!strips.length&&<div className="waveempty">{data?'Select a signal or choose a net in the Navigator.':'Run a simulation to inspect waveforms.'}</div>}</div></div>
    {data&&<div className="readout mono">{data.variables[0]?.name} · Cursor {fmt(hoverIndex===undefined?undefined:xs?.[hoverIndex],xUnit)} · A {fmt(cursors[0]??undefined,xUnit)} · B {fmt(cursors[1]??undefined,xUnit)} · Δ {fmt(cursors[0]!=null&&cursors[1]!=null?cursors[1]-cursors[0]:undefined,xUnit)}{traces.map(t=><span key={t.name}> · {t.name} {fmt(hoverIndex===undefined?undefined:t.ys[hoverIndex],t.unit)} Δ {fmt(indexes[0]!=null&&indexes[1]!=null?t.ys[indexes[1]]!-t.ys[indexes[0]]!:undefined,t.unit)}</span>)}</div>}</>;
}
