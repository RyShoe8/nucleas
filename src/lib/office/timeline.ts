import {chooseDestinations,makeWorld,routeBetween,type Actor,type World,type DeskCollaboration,type CompanyVisit,type OfficeMeeting} from '@/components/os/modules/office/officeSimulation';
import type {Room} from '@/components/os/modules/office/officeState';
import type {Amenity} from '@/components/os/modules/office/officeActivities';
import type {ObjectVisit} from '@/components/os/modules/office/officeSceneObjects';
import {newRecreation,changeRecreation,poolBusy,type Recreation} from './recreation';

export type VisitTarget=Amenity|'desk'|ObjectVisit|CompanyVisit;
export interface OfficeScene {
  at:number;
  contextAt:number;
  metricsAt:number;
  world:World;
  actors:Actor[];
  overrides:Record<string,VisitTarget>;
  recreation?:Recreation;
  ambientAt?:number;
  reviews?:DeskCollaboration[];
  meetings?:OfficeMeeting[];
}
export interface OfficeSnapshot {revision:number;serverTime:number;scene:OfficeScene}

/** Position comes from the server's timestamp, not from a viewer's frame count. */
export function projectActor(actor:Actor,seconds:number):Actor {
  if(actor.arrived||seconds<=0)return actor;
  const next={...actor,point:{...actor.point},route:[...actor.route]};
  let remaining=seconds*(actor.destination.review||actor.privateCompanyId?170:58);
  while(next.route.length) {
    const point=next.route[0],dx=point.x-next.point.x,dy=point.y-next.point.y,length=Math.hypot(dx,dy);
    if(Math.abs(dx)>1)next.facing=dx<0?-1:1;
    if(length>remaining){next.point={x:next.point.x+dx*remaining/length,y:next.point.y+dy*remaining/length};break;}
    next.point=point;next.route.shift();remaining-=length;
  }
  next.arrived=next.route.length===0;
  return next;
}

export function advanceScene(previous:OfficeScene|null,rooms:Room[]|undefined,now:number,command?:{personId:string;target:VisitTarget},reviews:DeskCollaboration[]=previous?.reviews??[],meetings:OfficeMeeting[]=previous?.meetings??[]):OfficeScene {
  const world=rooms?makeWorld(rooms):previous!.world;
  const overrides={...previous?.overrides};
  const people=new Map(world.people.map(p=>[p.id,p]));
  for(const id of Object.keys(overrides)) {
    const person=people.get(id);
    if(!person||person.desk.state==='working')delete overrides[id];
  }
  if(command)overrides[command.personId]=command.target;
  reviews=reviews.filter(r=>r.expiresAt>now);
  meetings=meetings.filter(m=>m.expiresAt>now);
  const desired=chooseDestinations(world,now/1000,overrides,reviews,meetings);
  const old=new Map(previous?.actors.map(actor=>[actor.id,actor]));
  const previousHomes=new Map(previous?.world.people.map(p=>[p.id,p.home.point]));
  const actors=world.people.map(person=>{
    const home=previousHomes.get(person.id);
    const saved=home?.x===person.home.point.x&&home?.y===person.home.point.y?old.get(person.id):undefined;
    let actor:Actor=saved?projectActor(saved,Math.max(0,(now-previous!.at)/1000)):{id:person.id,point:person.home.point,destination:person.home,route:[],arrived:true,facing:1};
    const destination=desired.get(person.id)!;
    // Finish the current safe route, then start the next. Every viewer receives that same decision.
    if(actor.arrived) {
      if(actor.destination.key!==destination.key||actor.point.x!==destination.point.x||actor.point.y!==destination.point.y) {
        const route=routeBetween(actor.destination,destination,world);
        actor={...actor,destination,route,arrived:route.length===0,pending:undefined};
      } else actor={...actor,destination,pending:undefined};
    }
    if(person.desk.human) {
      actor.privateCompanyId=actor.destination.companyId??actor.privateCompanyId;
      if(actor.arrived&&actor.destination.key===person.home.key)delete actor.privateCompanyId;
    }
    return actor;
  });
  let recreation=previous?.recreation??newRecreation(now);
  // Staff use the real shared games. Human actions reserve them for a minute;
  // ambient actions have their own cadence so several objects can be used together.
  let ambientAt=previous?.ambientAt??0;
  const humanUsing=recreation.updatedAt>ambientAt&&now-recreation.updatedAt<60000;
  if(!humanUsing&&now-ambientAt>=10000){
    const occupants=(amenity:string)=>actors.filter(a=>a.arrived&&a.destination.amenity===amenity);
    if(!poolBusy(recreation,now)&&occupants('pool').length>=2){
      const cue=recreation.pool.balls.find(b=>b.id===0)!,target=recreation.pool.balls.find(b=>b.id>0&&!b.pocketed);
      recreation=changeRecreation(recreation,target?{kind:'pool-shot',revision:recreation.revision,angle:Math.atan2(target.y-cue.y,target.x-cue.x),power:220}:{kind:'pool-reset',revision:recreation.revision},now);
      const players=occupants('pool').sort((a,b)=>a.id.localeCompare(b.id));
      if(target&&recreation.pool.lastShot)recreation.pool.lastShot.playerId=players[(recreation.pool.shots-1)%players.length].id;
    }
    if(occupants('gaming').length){
      if(!recreation.tv.on||recreation.tv.matched.length===12)recreation=changeRecreation(recreation,{kind:'tv-reset',revision:recreation.revision},now);
      const open=recreation.tv.open.length===1?recreation.tv.open:[];
      const choices=recreation.tv.cards.map((_,i)=>i).filter(i=>!recreation.tv.matched.includes(i)&&!open.includes(i));
      if(choices.length)recreation=changeRecreation(recreation,{kind:'tv-card',revision:recreation.revision,card:choices[Math.floor(now/10000)%choices.length]},now);
    }
    for(const object of ['coffee','water','plant','projector','reception'] as const)if(occupants(object).length&&now-(recreation.objects[object]??0)>=30000)
      recreation=changeRecreation(recreation,{kind:'object-use',revision:recreation.revision,object},now);
    ambientAt=now;
  }
  return {at:now,contextAt:rooms?now:previous!.contextAt,metricsAt:previous?.metricsAt??now,world,actors,overrides,recreation,ambientAt,reviews,...(meetings.length?{meetings}:{})};
}

/** Filter after allocation: permissions must never reposition shared studios or reshuffle seats. */
export function visibleSnapshot(snapshot:OfficeSnapshot,allowed:Set<string>):OfficeSnapshot {
  const world=snapshot.scene.world;
  const permitted=(room:Room)=>room.kind==='management'||allowed.has(room.companyId);
  const cleanRoom=(room:Room):Room=>room.kind!=='management'?room:{...room,desks:room.desks.map(d=>({...d,reports:d.reports?.filter(r=>allowed.has(r.companyId)),jobs:d.reports?.filter(r=>allowed.has(r.companyId)).length??0}))};
  const people=world.people.filter(p=>permitted(p.room)).map(p=>p.desk.human?{...p,room:cleanRoom(p.room),desk:{...p.desk,reports:p.desk.reports?.filter(r=>allowed.has(r.companyId)),jobs:p.desk.reports?.filter(r=>allowed.has(r.companyId)).length??0}}:p);
  const ids=new Set(people.map(p=>p.id));
  const actors=snapshot.scene.actors.filter(a=>ids.has(a.id)).map(actor=>{
    if(!actor.privateCompanyId||allowed.has(actor.privateCompanyId))return actor;
    const person=people.find(p=>p.id===actor.id)!;
    return {id:actor.id,point:person.home.point,destination:person.home,route:[],arrived:true,facing:1};
  });
  const recreation=snapshot.scene.recreation;
  const shot=recreation?.pool.lastShot;
  const visibleRecreation=recreation&&shot?.playerId&&!actors.some(a=>a.id===shot.playerId)
    ? {...recreation,pool:{...recreation.pool,lastShot:{...shot,playerId:undefined}}}:recreation;
  return {...snapshot,scene:{...snapshot.scene,recreation:visibleRecreation,reviews:snapshot.scene.reviews?.filter(r=>allowed.has(r.companyId)),meetings:snapshot.scene.meetings?.filter(m=>allowed.has(m.companyId)),world:{...world,people,suites:world.suites.filter(s=>permitted(s.room)).map(s=>({...s,room:cleanRoom(s.room)}))},actors,overrides:{}}};
}
