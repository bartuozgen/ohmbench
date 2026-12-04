import type { WaveDataset } from './coreAdapter';
export function decimate(xs:Float64Array,ys:Float64Array,left:number,right:number,width:number,log=false) {
  const result:{x:number;y:number}[]=[];
  let bucket=-1,first=0,last=0,min=0,max=0;
  const project=(x:number)=>(log?Math.log10(x):x);
  const low=project(left),span=project(right)-low;
  if(!Number.isFinite(span)||span<=0||width<=0)return result;
  const flush=()=>{if(bucket===-1)return;for(const i of [...new Set([first,min,max,last])].sort((a,b)=>a-b))result.push({x:(project(xs[i]!)-low)/span,y:ys[i]!});};
  for(let i=0;i<Math.min(xs.length,ys.length);i++){
    const x=xs[i]!,y=ys[i]!;
    if(x<left||x>right||!Number.isFinite(x)||!Number.isFinite(y))continue;
    const pixel=Math.min(width-1,Math.floor((project(x)-low)/span*width));
    if(pixel!==bucket){flush();first=min=max=i;bucket=pixel;}
    if(y<ys[min]!)min=i;if(y>ys[max]!)max=i;last=i;
  }
  flush();return result;
}
export function paddedRange(min:number,max:number,log=false):[number,number] {
  if(!Number.isFinite(min)||!Number.isFinite(max))return log?[1,10]:[0,1];
  if(min<max)return [min,max];
  if(log)return [min/Math.sqrt(10),min*Math.sqrt(10)];
  const padding=Math.abs(min)*.05||1;
  return [min-padding,max+padding];
}

export function drawTrace(ctx:Pick<CanvasRenderingContext2D,'beginPath'|'arc'|'fill'|'moveTo'|'lineTo'|'stroke'>,
  points:ReturnType<typeof decimate>,left:number,width:number,ordinate:(y:number)=>number) {
  if(!points.length)return;
  ctx.beginPath();
  if(points.length===1){
    const {x,y}=points[0]!;
    ctx.arc(left+x*width,ordinate(y),3,0,Math.PI*2);
    ctx.fill();
    return;
  }
  for(const [index,{x,y}] of points.entries()){
    const px=left+x*width,py=ordinate(y);
    if(index)ctx.lineTo(px,py);else ctx.moveTo(px,py);
  }
  ctx.stroke();
}

export function axisTicks(min:number,max:number,intervals:number,log=false):number[] {
  if(log){
    if(!(min>0&&max>min))return [];
    const first=Math.ceil(Math.log10(min)-1e-12),last=Math.floor(Math.log10(max)+1e-12);
    return Array.from({length:last-first+1},(_,i)=>10**(first+i));
  }
  const ideal=(max-min)/intervals;
  if(!(ideal>0&&Number.isFinite(ideal)))return [];
  const magnitude=10**Math.floor(Math.log10(ideal));
  if(!magnitude)return [];
  const step=([1,2,5,10].find(n=>n*magnitude>=ideal)??10)*magnitude;
  const first=Math.ceil(min/step-1e-9),last=Math.floor(max/step+1e-9);
  return Array.from({length:last-first+1},(_,i)=>(first+i)*step);
}

export function horizontalTickLabels(ticks:{x:number;label:string}[],width:number,measure:(label:string)=>number) {
  const margin=3,gap=8,space=Math.max(0,width-2*margin);
  if(!ticks.length||!space)return [];
  const layout=({x,label}:typeof ticks[number],limit=space)=>{
    const length=Math.min(measure(label),limit);
    return {label,length,left:Math.max(margin,Math.min(width-margin-length,x-length/2))};
  };
  const first=layout(ticks[0]!);
  if(ticks.length===1)return [first];
  const last=layout(ticks.at(-1)!);
  if(first.left+first.length+gap>last.left){
    // Reserve room for both endpoint labels even on a very narrow plot.
    const separation=Math.min(gap,space/4);
    const limit=(space-separation)/2;
    const left=layout(ticks[0]!,limit),right=layout(ticks.at(-1)!,limit);
    return [{...left,left:margin},{...right,left:width-margin-right.length}];
  }
  const labels=[first];
  let next=first.left+first.length+gap;
  for(const tick of ticks.slice(1,-1)){
    const label=layout(tick);
    if(label.left<next||label.left+label.length+gap>last.left)continue;
    labels.push(label);
    next=label.left+label.length+gap;
  }
  return [...labels,last];
}

export function axisUnit(unit:string|undefined) {
  switch(unit?.toLowerCase()){
    case 'frequency':return 'Hz';
    case 'voltage':return 'V';
    case 'current':return 'A';
    case 'time':return 's';
    case 'notype':return '';
    default:return unit??'';
  }
}

export const fmt=(n:number|undefined,unit='')=>formatEngineering(n,unit,4);
export function nearest(xs:Float64Array,value:number){
  let best=0;
  for(let i=1;i<xs.length;i++)if(Math.abs(xs[i]!-value)<Math.abs(xs[best]!-value))best=i;
  return best;
}

export function engineering(value:number,unit:string) {
  return formatEngineering(value,unit,unit==='Ω'?4:3);
}

export function formatEngineering(value:number|undefined,unit:string,precision:number) {
  if (value===undefined||!Number.isFinite(value)) return '—';
  const prefixes=['f','p','n','µ','m','','k','M','G','T'];
  const prefixable=value!==0&&!['1/V','dB','°'].includes(unit);
  let exponent=prefixable?Math.floor(Math.log10(Math.abs(value))/3):0;
  const scaled=()=>Number((value/10**(3*exponent)).toPrecision(precision));
  if(prefixable&&Math.abs(scaled())>=1000)exponent++;
  if(exponent < -5 || exponent > 4)return [value.toExponential(precision-1),unit].filter(Boolean).join(' ');
  return (scaled()+' '+prefixes[exponent+5]+unit).trim();
}
/** Prefers the output node, then the first node voltage that changes over the sweep. */
export function initialSignal({variables,real,imag}:Pick<WaveDataset,'variables'|'real'|'imag'>):string|undefined {
  const magnitude=(v:number,i:number)=>Math.hypot(real[v]![i]!,imag?.[v]?.[i]??0);
  const varies=(v:number)=>{
    const start=magnitude(v,0);
    return real[v]!.some((_,i)=>Math.abs(magnitude(v,i)-start)>1e-6*Math.max(start,1e-9));
  };
  const index=variables.findIndex(v=>/^v\(out\)$/i.test(v.name));
  const voltage=variables.findIndex((v,i)=>i>0&&/^v\(/i.test(v.name)&&varies(i));
  return variables[index>=0?index:voltage>0?voltage:1]?.name;
}
