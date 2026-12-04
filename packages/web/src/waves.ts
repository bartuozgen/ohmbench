export function decimate(xs:Float64Array,ys:Float64Array,left:number,right:number,width:number,log=false) {
  const result:{x:number;y:number}[]=[];
  let bucket=-1,first=0,last=0,min=0,max=0;
  const project=(x:number)=>(log?Math.log10(x):x);
  const low=project(left),span=project(right)-low;
  if(!Number.isFinite(span)||span<=0||width<=0)return result;
  const flush=()=>{if(bucket===-1)return;for(const i of [...new Set([first,min,max,last])].sort((a,b)=>a-b))result.push({x:(project(xs[i]!)-low)/span,y:ys[i]!});};
  for(let i=0;i<Math.min(xs.length,ys.length);i++){
    const x=xs[i]!,y=ys[i]!;
    if(x<left||x>right||!Number.isFinite(x+y))continue;
    const pixel=Math.min(width-1,Math.floor((project(x)-low)/span*width));
    if(pixel!==bucket){flush();first=min=max=i;bucket=pixel;}
    if(y<ys[min]!)min=i;if(y>ys[max]!)max=i;last=i;
  }
  flush();return result;
}
export const fmt=(n:number|undefined)=>n==null||!Number.isFinite(n)?'—':Number(n.toPrecision(5)).toString();
export function nearest(xs:Float64Array,value:number){
  let best=0;
  for(let i=1;i<xs.length;i++)if(Math.abs(xs[i]!-value)<Math.abs(xs[best]!-value))best=i;
  return best;
}

export function engineering(value:number,unit:string) {
  if (!Number.isFinite(value)) return '—';
  const prefixes=['f','p','n','µ','m','','k','M','G','T'];
  const exponent=value && unit && unit!=='1/V' ? Math.max(-5,Math.min(4,Math.floor(Math.log10(Math.abs(value))/3))) : 0;
  return (Number((value/10**(3*exponent)).toPrecision(unit==='Ω'?4:3))+' '+prefixes[exponent+5]+unit).trim();
}
