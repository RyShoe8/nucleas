import {describe,it,expect} from 'vitest';
import {buildOffice} from './officeState';
import {makeWorld,chooseDestinations,routeBetween} from './officeSimulation';
import {sceneObjects,objectDestination} from './officeSceneObjects';
const rooms=()=>buildOffice({companies:[{id:'a',name:'PlayBound',relationship:'owned'},{id:'b',name:'Home End',relationship:'client'}],jobs:[],activity:[],today:[],assignments:['a','b'].flatMap(companyId=>(['design','creative','engineering','marketing'] as const).map(role=>({companyId,role,active:true,displayName:role})))});
describe('interactive studio inventory',()=>{
 it('has themed, uniquely addressable objects with accessible routes inside each studio',()=>{
  const world=makeWorld(rooms()),objects=sceneObjects(world);
  expect(new Set(objects.map(o=>o.id)).size).toBe(objects.length);
  expect(objects.find(o=>o.companyId==='a'&&o.kind==='arcade')).toBeDefined();
  expect(objects.find(o=>o.companyId==='b'&&o.kind==='model')).toBeDefined();
  for(const o of objects){
   const suite=world.suites.find(s=>s.room.companyId===o.companyId)!;
   expect(o.point.x-o.width/2).toBeGreaterThan(suite.x);
   expect(o.point.x+o.width/2).toBeLessThan(suite.x+suite.w);
   expect(o.destination.point.y).toBeLessThan(suite.y+suite.h);
   const person=world.people.find(p=>p.room.companyId===o.companyId)!;
   const route=routeBetween(person.home,o.destination);
   expect(route.at(-1)).toEqual(o.destination.point);
   expect(route.length).toBeGreaterThan(2);
   expect(route.every(p=>p.x>0&&p.y>0&&p.x<world.width&&p.y<world.height)).toBe(true);
  }
 });
 it('reserves an object for one person and never permits another company’s object',()=>{
  const world=makeWorld(rooms()),own=world.people.filter(p=>p.room.companyId==='a'),foreign=world.people.find(p=>p.room.companyId==='b')!;
  const target='object:a:0' as const;
  const places=chooseDestinations(world,0,{[own[0].id]:target,[own[1].id]:target,[foreign.id]:target});
  expect(places.get(own[0].id)?.key).toBe(target);
  expect(places.get(own[1].id)?.objectId).toBeUndefined();
  expect(places.get(foreign.id)).toBe(foreign.home);
  expect(objectDestination(world,target,'b')).toBeNull();
 });
 it('gives active work priority and preserves independent visits to different objects',()=>{
  const world=makeWorld(rooms()),people=world.people.filter(p=>p.room.companyId==='a');
  people[0].desk.state='working';
  const places=chooseDestinations(world,0,{[people[0].id]:'object:a:0',[people[1].id]:'object:a:1',[people[2].id]:'object:a:2'});
  expect(places.get(people[0].id)).toBe(people[0].home);
  expect(places.get(people[1].id)?.objectId).toBe('a:1');
  expect(places.get(people[2].id)?.objectId).toBe('a:2');
 });
});
