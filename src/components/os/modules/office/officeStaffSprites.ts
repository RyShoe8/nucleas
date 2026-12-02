import {employeeAppearance} from '@/lib/companies/employeeIdentity';
import {OfficeSpriteAtlas} from './officeSpriteAtlas';
import type {DeskFacing} from './officeSimulation';
import type {CharacterPose} from './officeCharacter';

/** Four directional illustrations; animation moves separate body/leg layers, never the whole card. */
export class OfficeStaffSprites {
  private atlas:OfficeSpriteAtlas;
  private bases=new Map<string,HTMLCanvasElement>();
  constructor(invalidate:()=>void){this.atlas=new OfficeSpriteAtlas(invalidate,'/office/pixel/staff-atlas.webp');}
  frame(id:string,facing:DeskFacing,pose:CharacterPose,frame:number):HTMLCanvasElement|null{
    const key=`${id}:${facing}`,appearance=employeeAppearance(id);
    let base=this.bases.get(key);
    if(!base){
      base=document.createElement('canvas');base.width=64;base.height=90;
      const c=base.getContext('2d')!;
      if(!this.atlas.draw(c,({south:0,east:1,north:2,west:3}[facing])*6+appearance.head,32,89,62,86))return null;
      // Small, stable outfit variation keeps employees recognizable across clients and sessions.
      const clothes=document.createElement('canvas');clothes.width=64;clothes.height=90;
      const cc=clothes.getContext('2d')!;cc.filter=`hue-rotate(${(appearance.shirtHue%12-6)*7}deg)`;cc.drawImage(base,0,0);
      c.drawImage(clothes,20,48,24,20,20,48,24,20);clothes.width=clothes.height=0;
      if(facing!=='north'){c.fillStyle=['#f2cc6b','#a8c5df','#dda59a','#a8c6ad'][appearance.accessory];c.fillRect(facing==='east'?36:25,56,3,4);}
      this.bases.set(key,base);
      if(this.bases.size>192){const oldest=this.bases.keys().next().value!;this.bases.get(oldest)!.width=0;this.bases.delete(oldest);}
    }
    const image=document.createElement('canvas');image.width=64;image.height=90;const c=image.getContext('2d')!;c.imageSmoothingEnabled=false;
    const seated=['sit','type','game','talk-seated','listen-seated'].includes(pose),walking=pose==='walk';
    const step=walking?[0,1,2,1,0,-1,-2,-1][frame%8]:0,bob=walking&&frame%4===1?-1:0;
    if(seated){c.drawImage(base,0,0,64,68,0,7,64,68);c.drawImage(base,0,68,64,22,0,75,64,12);}
    else{c.drawImage(base,0,0,64,68,0,bob,64,68);c.drawImage(base,0,68,32,22,-step,68-Math.abs(step),32,22);c.drawImage(base,32,68,32,22,32+step,68-Math.abs(-step),32,22);}
    const r=(x:number,y:number,w:number,h:number,color:string)=>{c.fillStyle=color;c.fillRect(x,y,w,h);};
    const hand=frame%2;
    if(pose==='read'||pose==='listen-seated'){r(18,59,28,12,'#3c3543');r(19,60,12,9,'#f2dfb4');r(33,60,12,9,'#e5cfa0');r(32,60,1,10,'#927756');r(21,63,7,1,'#ab9471');}
    if(pose==='discuss'||pose==='talk-seated'){const skin=['#aa6c47','#f0c49a','#96603e','#c68d5f','#efccaf','#e5ae7d'][appearance.head];r(17,57,18,16,'#454453');r(19,59,14,12,'#eddfb7');r(21,62,10,1,'#aa997b');r(facing==='west'?8:45,51-hand*4,10,4,skin);}
    if(pose==='coffee'){r(42,48+hand*3,9,11,'#39343f');r(43,49+hand*3,7,8,'#f5dfb4');r(50,50+hand*3,3,6,'#dab785');}
    if(pose==='game'){r(22,67,23,6,'#282a3c');r(24,69,5,1,'#ddd7c4');r(26,67,1,5,'#ddd7c4');r(39,68,2,2,'#d37859');}
    if(pose==='type'||pose==='arcade'){const skin=['#aa6c47','#f0c49a','#96603e','#c68d5f','#efccaf','#e5ae7d'][appearance.head];r(facing==='west'?12:43,65+hand,6,3,skin);r(facing==='west'?14:41,69-hand,6,3,skin);}
    if(pose==='water'){r(43,60,11,11,'#628f9b');r(45,57,6,3,'#a3c7c9');r(53,57,6,4,'#8cb6bc');r(59,61+hand*2,2,6,'#93d3dc');}
    if(pose==='draw'||pose==='present'){r(47,43-hand*3,2,25,'#c6a270');r(47,41-hand*3,2,3,'#456c84');}
    if(pose==='pool'){
      const dx=facing==='west'?-1:facing==='east'?1:0,dy=facing==='north'?-1:facing==='south'?1:0;
      const reach=frame===2?10:frame===3?6:frame?2:0;
      // A short backswing, stroke, and follow-through; only the current shooter uses this pose.
      const x=32+dx*(16+reach),y=57+dy*(10+reach);
      c.strokeStyle='#d7b778';c.lineWidth=3;c.beginPath();c.moveTo(x-dx*22,y-dy*22);c.lineTo(x+dx*27,y+dy*27);c.stroke();
      r(x-3,y-2,6,4,['#aa6c47','#f0c49a','#96603e','#c68d5f','#efccaf','#e5ae7d'][appearance.head]);
    }
    return image;
  }
  dispose(){this.atlas.dispose();for(const b of this.bases.values())b.width=b.height=0;this.bases.clear();}
}
