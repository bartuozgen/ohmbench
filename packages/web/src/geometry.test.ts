import {describe,expect,it} from 'vitest';
import {annotationFont,fit,orient,placeLabel,world,screen,zoom,snap,route,overlaps,bounds} from './geometry';
describe('viewport',()=>{
  const view={scale:1.73,x:-19,y:307},cursor={x:22.5,y:-50};
  it.each([.001,.5,1,8,1e4])('keeps the cursor fixed at zoom %f',factor=>{
    const q=screen(zoom(view,cursor,factor),world(view,cursor));
    expect(q.x).toBeCloseTo(cursor.x,8);expect(q.y).toBeCloseTo(cursor.y,8);
  });
  it('fits negative coordinates and a degenerate extent',()=>{
    const b={left:-520,right:80,top:-10,bottom:-10},v=fit(b,800,400);
    expect(screen(v,{x:b.left,y:b.top}).x).toBeGreaterThan(0);
    expect(screen(v,{x:b.right,y:b.bottom}).x).toBeLessThan(800);
  });
  it('covers all orthogonal orientations',()=>{
    const p={x:10,y:20};
    expect([0,1].flatMap(f=>[0,1,2,3].map(r=>Object.values(orient(p,r,f))))).toEqual([[10,20],[-20,10],[-10,-20],[20,-10],[-10,20],[-20,-10],[10,-20],[20,10]]);
  });
  it('culls disjoint extents and includes touching edges',()=>{
    const a=bounds({x:5,y:5},{x:-5,y:-5});
    expect(overlaps(a,{left:5,right:9,top:5,bottom:9})).toBe(true);
    expect(overlaps(a,{left:6,right:9,top:5,bottom:9})).toBe(false);
  });
});
describe('schematic overlays',()=>{
  const extent={left:0,top:0,right:200,bottom:160};
  const device={left:70,top:50,right:115,bottom:100};
  it('scales operating-point text and places it outside device text, pins and wires',()=>{
    expect(annotationFont(.5)).toBeNull();
    expect(annotationFont(.8)).toBeCloseTo(8.8);
    expect(annotationFont(2)).toBe(22);
    const occupied=[device,{left:116,top:58,right:162,bottom:90},{left:32,top:68,right:70,bottom:82}];
    const label=placeLabel(device,44,14,extent,occupied,6)!;
    expect(label).toBeDefined();
    expect(occupied.every(box=>!overlaps(label,box))).toBe(true);
    expect(placeLabel(device,44,14,extent,[extent],6)).toBeUndefined();
  });
  it('fits the entire proposal label away from the supply text and selection outline',()=>{
    const supply={left:55,top:16,right:88,bottom:44};
    const marker={left:device.left-4,top:device.top-4,right:device.right+4,bottom:device.bottom+4};
    const label=placeLabel(device,96,18,extent,[marker,supply],6)!;
    expect(label).toBeDefined();
    expect(label.right-label.left).toBe(96);
    expect(label.right).toBeLessThanOrEqual(extent.right);
    expect(label.left).toBeGreaterThanOrEqual(extent.left);
    expect([marker,supply].some(box=>overlaps(label,box))).toBe(false);
  });
});
describe('orthogonal router',()=>{
  const a={x:0,y:10},b={x:20,y:-20};
  it.each([false,true])('routes through one bend, vertical first %s',vertical=>{
    const points=route(a,b,vertical);expect(points).toEqual([a,vertical?{x:0,y:-20}:{x:20,y:10},b]);
  });
  it('drops zero-length segments and retains off-grid pin coordinates',()=>{
    expect(route(a,a)).toEqual([a]);expect(route(a,{x:0,y:12.5})).toEqual([a,{x:0,y:12.5}]);
    expect(snap({x:-14,y:16})).toEqual({x:-10,y:20});
  });
});
