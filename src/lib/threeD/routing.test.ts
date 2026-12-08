import {describe,it,expect} from 'vitest';
import {routeThreeD, type TripoCapacity} from './routing';
const capacity:TripoCapacity={connected:true,freeEntitlement:true,credits:20,requiredCredits:10,checkedAt:1000,exportAllowed:true};
describe('free-only 3D routing',()=>{
    it('uses verified fresh free credits first',()=>expect(routeThreeD('image-to-3d',capacity,[],1000).provider).toBe('tripo'));
    it.each([{credits:null},{credits:0},{freeEntitlement:false},{exportAllowed:false},{requiredCredits:null},{credits:NaN},{checkedAt:2000}])('does not guess capacity: %j',change=>expect(routeThreeD('image-to-3d',{...capacity,...change},[],1000).state).toBe('waiting_for_capacity'));
    it('rejects stale credit observations',()=>expect(routeThreeD('rig',capacity,[],62000).state).toBe('waiting_for_capacity'));
    it('only falls back to a compatible available licensed engine',()=>{
        const engines=[{id:'unavailable',available:false,licenseApproved:true,operations:['rig' as const]}, {id:'local',available:true,licenseApproved:true,operations:['rig' as const]}];
        expect(routeThreeD('rig',{...capacity,credits:0},engines,1000).provider).toBe('local');
        expect(routeThreeD('texture',{...capacity,credits:0},engines,1000).state).toBe('waiting_for_capacity');
    });
});
