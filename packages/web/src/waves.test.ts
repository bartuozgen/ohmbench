import {it,expect} from 'vitest';
import {decimate,nearest} from './waves';
it('preserves a narrow transient and limits a million samples to four per pixel',()=>{
  const xs=Float64Array.from({length:1e6},(_,i)=>i),ys=new Float64Array(xs.length);
  ys[543210]=7;ys[543211]=-13;
  const out=decimate(xs,ys,0,999999,768);
  expect(out.length).toBeLessThanOrEqual(4*768);expect(out.some(p=>p.y===7)).toBe(true);
  expect(out.some(p=>p.y===-13)).toBe(true);
  expect(out[0]?.x).toBe(0);expect(out.at(-1)?.x).toBe(1);
});
it('projects decades equally and excludes data outside the visible window',()=>{
  const xs=Float64Array.of(0,1,10,100,1000);
  expect(decimate(xs,xs,1,100,10,true).map(p=>p.x)).toEqual([0,.5,1]);
});
it('handles empty viewports, non-finite data and descending sweeps',()=>{
  const xs=Float64Array.of(10,5,0);
  expect(decimate(xs,xs,2,2,50)).toEqual([]);
  expect(decimate(xs,Float64Array.of(1,NaN,3),0,10,50).map(p=>p.y)).toEqual([1,3]);
  expect(nearest(xs,4)).toBe(1);
});
