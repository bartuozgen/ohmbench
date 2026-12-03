import {drawRecord, type buildScene} from './scene';
import {overlaps,world,bounds,type View} from './geometry';
import type {Library} from './model';
type Scene=ReturnType<typeof buildScene>;
type Ink=Parameters<typeof drawRecord>[3];
interface Buffer {scene:Scene;scale:number;skin:string;pixel:number;width:number;height:number;originX:number;originY:number;image:HTMLCanvasElement}
export class RenderCache {
  private buffer?:Buffer;
  paint(ctx:CanvasRenderingContext2D,scene:Scene,lib:Library,ink:Ink,skin:string,view:View,w:number,h:number,pixel:number){
    let b=this.buffer;
    const left=-view.x,top=-view.y;
    if(!b||b.scene!==scene||b.scale!==view.scale||b.skin!==skin||b.pixel!==pixel||
      left<b.originX||top<b.originY||left+w>b.originX+b.width||top+h>b.originY+b.height){
      const margin=96,width=Math.ceil(w)+margin*2,height=Math.ceil(h)+margin*2;
      const image=b?.image??document.createElement('canvas');
      image.width=Math.ceil(width*pixel);image.height=Math.ceil(height*pixel);
      const target=image.getContext('2d');if(!target)return;
      const originX=Math.floor(left)-margin,originY=Math.floor(top)-margin;
      const offset={x:-originX,y:-originY,scale:view.scale};
      const visible=bounds(world(offset,{x:0,y:0}),world(offset,{x:width,y:height}));
      target.setTransform(pixel*view.scale,0,0,pixel*view.scale,-pixel*originX,-pixel*originY);
      for(const item of scene.items)if(overlaps(visible,item.box))drawRecord(target,item.record,lib,ink,view.scale);
      this.buffer=b={scene,scale:view.scale,skin,pixel,width,height,originX,originY,image};
    }
    ctx.drawImage(b.image,b.originX-left,b.originY-top,b.image.width/pixel,b.image.height/pixel);
  }
}
