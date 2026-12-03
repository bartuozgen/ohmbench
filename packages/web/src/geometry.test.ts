import {describe,expect,it} from 'vitest';
import {fit,orient,world,screen,zoom,snap,route,overlaps,bounds} from './geometry';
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
