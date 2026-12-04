import {it,expect,vi} from 'vitest';
import {axisTicks,axisUnit,decimate,drawTrace,fmt,horizontalTickLabels,initialSignal,nearest,paddedRange} from './waves';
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
it('pads constant ordinates and centers a single sample on a log scale',()=>{
  const [left,right]=paddedRange(10,10,true);
  const points=decimate(Float64Array.of(10),Float64Array.of(.5),left,right,80,true);
  expect(points[0]?.x).toBeCloseTo(.5);
  const [lo,hi]=paddedRange(.5,.5);
  expect([lo,hi]).toEqual([.475,.525]);
  expect(paddedRange(0,0)).toEqual([-1,1]);
  const ctx={beginPath:vi.fn(),arc:vi.fn(),fill:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn()};
  const ordinate=(y:number)=>60-Math.round((y-lo)/(hi-lo)*40);
  drawTrace(ctx,points,10,80,ordinate);
  expect(ctx.arc).toHaveBeenCalledWith(50,40,3,0,Math.PI*2);
  expect(ctx.fill).toHaveBeenCalledOnce();
  drawTrace(ctx,[{x:0,y:.5},{x:1,y:.5}],10,80,ordinate);
  expect(ctx.moveTo).toHaveBeenCalledWith(10,40);
  expect(ctx.lineTo).toHaveBeenCalledWith(90,40);
  expect(ctx.stroke).toHaveBeenCalledOnce();
});
it('marks each decade with engineering units and uses round linear ticks',()=>{
  const ticks=axisTicks(10,999999999.999987,4,true);
  expect(ticks).toEqual([10,100,1000,10000,100000,1000000,10000000,100000000,1000000000]);
  expect(ticks.filter((_,i)=>i%2===0).map(tick=>fmt(tick,axisUnit('frequency'))))
    .toEqual(['10 Hz','1 kHz','100 kHz','10 MHz','1 GHz']);
  expect(axisTicks(.0013,.0099,5).map(tick=>fmt(tick,axisUnit('time'))))
    .toEqual(['2 ms','4 ms','6 ms','8 ms']);
  expect([fmt(.05,axisUnit('voltage')),fmt(.00005,axisUnit('current')),fmt(-.5,'dB')])
    .toEqual(['50 mV','50 µA','-0.5 dB']);
});
it('formats measures with four significant digits and a missing-value placeholder',()=>{
  expect([fmt(.0000955598),fmt(198753.5124),fmt(44.39412),fmt(undefined)])
    .toEqual(['95.56 µ','198.8 k','44.39','—']);
});

it('keeps both endpoint tick labels inside when an interior tick would hide the last',()=>{
  const labels=horizontalTickLabels([
    {x:0,label:'10 Hz'},{x:69,label:'100 MHz'},{x:110,label:'1 GHz'},
  ],110,label=>label.length*7);
  expect(labels.map(label=>label.label)).toEqual(['10 Hz','1 GHz']);
  expect(labels[0]!.left).toBeGreaterThan(0);
  expect(labels[1]!.left+labels[1]!.length).toBeLessThan(110);
});

it('starts with the output node, else a node voltage that changes over the sweep',()=>{
  const variable=(name:string,index:number)=>({name,index,type:'voltage'});
  const data=(names:string[],...columns:number[][])=>({variables:names.map(variable),real:columns.map(c=>Float64Array.from(c))});
  expect(initialSignal(data(['frequency','gain','v(vdd)','v(left)'],[1,2,3],[9,0,0],[5,5,5],[4,3,1]))).toBe('v(left)');
  expect(initialSignal(data(['time','v(in)','v(out)'],[1,2],[0,1],[2,2]))).toBe('v(out)');
  expect(initialSignal(data(['time','i(v1)'],[1,2],[0,1]))).toBe('i(v1)');
});
