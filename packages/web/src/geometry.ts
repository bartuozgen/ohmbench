export type Point = { x: number; y: number };
export type Bounds = { left: number; top: number; right: number; bottom: number };
export type View = Point & { scale: number };
export const snap = (p: Point, step=10): Point => step>0?({ x: Math.round(p.x / step) * step, y: Math.round(p.y / step) * step }):p;
export const screen = (v: View, p: Point): Point => ({ x: p.x * v.scale + v.x, y: p.y * v.scale + v.y });
export const world = (v: View, p: Point): Point => ({ x: (p.x - v.x) / v.scale, y: (p.y - v.y) / v.scale });
export function zoom(v: View, cursor: Point, factor: number): View {
  const anchor = world(v, cursor);
  const scale = Math.max(.025, Math.min(24, v.scale * factor));
  return { scale, x: cursor.x - anchor.x * scale, y: cursor.y - anchor.y * scale };
}
export const bounds = (a: Point, b: Point): Bounds => ({ left: Math.min(a.x,b.x), right: Math.max(a.x,b.x), top: Math.min(a.y,b.y), bottom: Math.max(a.y,b.y) });
export const overlaps = (a: Bounds,b: Bounds) => a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
export function fit(b: Bounds | null,w: number,h: number,reservedLeft=42,limit=4): View {
  const left=Math.min(reservedLeft+11,w/2),right=Math.max(left,w-11);
  const center=(left+right)/2;
  if (!b) return { x:center, y:h/2, scale:1 };
  const scale=Math.max(Number.EPSILON,Math.min(limit,(right-left)/Math.max(1,b.right-b.left),(h-22)/Math.max(1,b.bottom-b.top)));
  return {scale,x:center-(b.left+b.right)*scale/2,y:h/2-(b.top+b.bottom)*scale/2};
}

export function annotationFont(scale:number):number|null {
  const size=scale*11;
  return size<8?null:size;
}

export function placeLabel(anchor:Bounds,width:number,height:number,extent:Bounds,occupied:Bounds[],gap:number):Bounds|undefined {
  const midX=(anchor.left+anchor.right-width)/2,midY=(anchor.top+anchor.bottom-height)/2;
  for(const offset of [gap,gap*2,gap*4]){
    const left=anchor.left-width-offset,right=anchor.right+offset,top=anchor.top-height-offset,bottom=anchor.bottom+offset;
    const candidates:[number,number][]=[
      [right,midY],[left,midY],[midX,top],[midX,bottom],
      [right,anchor.top],[right,anchor.bottom-height],[left,anchor.top],[left,anchor.bottom-height],
      [anchor.right-width,top],[anchor.left,top],[anchor.right-width,bottom],[anchor.left,bottom]
    ];
    for(const [x,y] of candidates){
      const box={left:x,top:y,right:x+width,bottom:y+height};
      if(box.left>=extent.left&&box.right<=extent.right&&box.top>=extent.top&&box.bottom<=extent.bottom&&
        !occupied.some(b=>overlaps(b,box)))return box;
    }
  }
}
export function orient(p: Point,rot: number,flip: number): Point {
  const x = flip ? -p.x : p.x, y = p.y;
  switch (rot % 4) { case 1: return {x:-y,y:x}; case 2: return {x:-x,y:-y}; case 3:return {x:y,y:-x}; default:return {x,y}; }
}
export function route(a: Point,b: Point,vertical=false): Point[] {
  if (a.x===b.x && a.y===b.y) return [a];
  if (a.x===b.x || a.y===b.y) return [a,b];
  return [a,vertical ? {x:a.x,y:b.y} : {x:b.x,y:a.y},b];
}
export function distance(p: Point,a: Point,b: Point) {
  const dx=b.x-a.x,dy=b.y-a.y;
  const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/(dx*dx+dy*dy || 1)));
  return Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);
}
