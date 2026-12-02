import {describe,it,expect} from 'vitest';
import {officeInteraction} from './officeInteraction';
import {amenityDestination,type Actor} from './officeSimulation';
import {newRecreation,changeRecreation} from '@/lib/office/recreation';
const actor=(id:string,slot:number):Actor=>{const destination=amenityDestination('pool',slot);return {id,point:destination.point,destination,route:[],arrived:true,facing:1};};
describe('shared office interactions',()=>{
  it('gives pool players distinct aiming, stroke and watching turns',()=>{
    const a=actor('a',0),b=actor('b',1),players=[a,b];
    expect(officeInteraction(a,players,10)?.pose).toBe('pool');
    expect(officeInteraction(b,players,10)?.pose).toBe('idle');
    const rec=changeRecreation(newRecreation(0),{kind:'pool-shot',revision:0,angle:0,power:200},10000);
    rec.pool.lastShot!.playerId='b';
    expect(officeInteraction(b,players,10.1,rec)).toMatchObject({pose:'pool',frame:2});
    expect(officeInteraction(a,players,10.1,rec)?.pose).toBe('idle');
    expect(officeInteraction(b,players,11.1,rec)?.pose).toBe('idle');
  });
  it('takes turns speaking at a meeting while keeping seated employees seated',()=>{
    const a=actor('a',0),b=actor('b',1);
    for(const [i,p] of [a,b].entries()){p.destination={...amenityDestination('conference',i),collaboration:true,label:'Planning'};p.point=p.destination.point;}
    expect(officeInteraction(a,[a,b],0)?.pose).toBe('talk-seated');
    expect(officeInteraction(b,[a,b],0)?.pose).toBe('listen-seated');
    expect(officeInteraction(a,[a,b],4)?.pose).toBe('listen-seated');
    expect(officeInteraction(b,[a,b],4)?.pose).toBe('talk-seated');
    a.arrived=false;expect(officeInteraction(a,[a,b],4)).toBeNull();
  });
});

