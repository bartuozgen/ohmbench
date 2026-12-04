import {useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {type Library} from './model';
import {buildScene,drawRecord} from './scene';
import {fit} from './geometry';
import {property} from './attrs';
import {engineering} from './waves';
export function Dialog({title,close,children}:{title:string;close():void;children:ReactNode}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return()=>el.close();},[]);
  return <dialog ref={ref} aria-label={title} onCancel={e=>{e.preventDefault();close();}}><div className="dialoghead"><b>{title}</b><button aria-label="Close dialog" className="btn" onClick={close}>×</button></div>{children}</dialog>;
}
export function Splitter({label,vertical=false,onDelta,className=''}:{label:string;className?:string;vertical?:boolean;onDelta(d:number):void}){
  const pos=useRef<number|null>(null);
  return <div className={'splitter '+(vertical?'horizontal ':'')+className} role="separator" aria-label={label} aria-orientation={vertical?'horizontal':'vertical'} tabIndex={0}
    onKeyDown={e=>{const neg=vertical?'ArrowUp':'ArrowLeft',plus=vertical?'ArrowDown':'ArrowRight';if(e.key===neg||e.key===plus){e.preventDefault();onDelta(e.key===neg?-12:12);}}}
    onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);pos.current=vertical?e.clientY:e.clientX;}}
    onPointerMove={e=>{if(pos.current==null)return;const v=vertical?e.clientY:e.clientX;onDelta(v-pos.current);pos.current=v;}} onPointerUp={()=>pos.current=null} onPointerCancel={()=>pos.current=null}/>;
}
const noProps:Record<string,string>={};
export function Preview({refName,lib,rot=0,flip=0,props=noProps}:{refName:string;lib:Library;rot?:0|1|2|3;flip?:0|1;props?:Record<string,string>}){
  const ref=useRef<HTMLCanvasElement>(null);
  useLayoutEffect(()=>{const el=ref.current!,ctx=el.getContext('2d');if(!ctx)return;const w=el.clientWidth,h=el.clientHeight,k=devicePixelRatio;
    el.width=w*k;el.height=h*k;ctx.scale(k,k);
    const sym=lib.get(refName);if(!sym)return;
    const record={kind:'instance' as const,id:'preview',symbol:refName,x:0,y:0,rot,flip,props:Object.entries(props).reduce((raw,[k,value])=>property(raw,k,value),'')};
    const v=fit(buildScene({records:[record],trailing:''},lib).fitBox,w,h,0);ctx.translate(v.x,v.y);ctx.scale(v.scale,v.scale);
    const css=getComputedStyle(el),col=(key:string)=>css.getPropertyValue('--s-'+key).trim();
    drawRecord(ctx,record,lib,{ink:col('ink'),wire:col('ink'),text:col('t2'),mark:col('mark')},v.scale);
  },[refName,lib,rot,flip,props]);return <canvas className="preview" ref={ref} aria-label="Symbol preview"/>;
}
export function usePreference<T extends string|number|boolean>(key:string,fallback:T) {
  const [value,set]=useState<T>(()=>{try{if(typeof window==='undefined')return fallback;const raw=localStorage.getItem('ohmbench.'+key);if(raw==null)return fallback;if(typeof fallback==='number'){const v=Number(raw);return Number.isFinite(v)?v as T:fallback;}return (typeof fallback==='boolean'?raw==='true':raw) as T;}catch{return fallback;}});
  useEffect(()=>{try{localStorage.setItem('ohmbench.'+key,String(value));}catch{}},[key,value]);return [value,set] as const;
}
export function opFields(data:Record<string,number>={},symbol=''){
  const v:Record<string,number>={};for(const [key,n] of Object.entries(data))v[key.toLowerCase()]=n;
  const pmos=/(?:p(?:mos|fet)|lv_p|hv_p)/i.test(symbol),mos=pmos||/(?:n(?:mos|fet)|psp|lv_n|hv_n)/i.test(symbol);
  const threshold=v.vth??v.von;
  let region:string|undefined;
  if(v.region==null&&mos&&v.vgs!=null&&v.vds!=null&&threshold!=null&&v.vdsat!=null){
    const polarity=pmos&&(v.vgs<0||v.vds<0)?-1:1;
    if(polarity*v.vds>=0){
      region=polarity*(v.vgs-threshold)<=0?'subthreshold':Math.abs(v.vds)>=Math.abs(v.vdsat)?'saturation':'linear';
    }
  }
  return [['Vov',v.vov??(v.vgs!=null&&(v.vth??v.von)!=null?v.vgs-(v.vth??v.von)!:undefined),'V'],['Vgs',v.vgs,'V'],['Vds',v.vds,'V'],['Vdsat',v.vdsat,'V'],['Vth',v.vth??v.von,'V'],['Id',v.id,'A'],['gm',v.gm,'S'],['gds',v.gds,'S'],['gm/Id',v.id&&v.gm!=null?v.gm/v.id:undefined,'1/V'],['ro',v.gds?1/v.gds:undefined,'Ω'],['region',v.region,'']].map(([key,value,unit])=>({key:String(key),text:typeof value==='number'?engineering(value,String(unit)):key==='region'&&region?region+' (est.)':'—'}));
}
