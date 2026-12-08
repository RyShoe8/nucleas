/** No cost-based fallback: only verified free execution is eligible. */
export type ThreeDOperation = 'image-to-3d' | 'text-to-3d' | 'rig' | 'animate' | 'texture';
export type FreeEngine = {id:string; available:boolean; operations:ThreeDOperation[]; licenseApproved:boolean};
export type TripoCapacity = {connected:boolean; freeEntitlement:boolean; credits:number|null; requiredCredits:number|null; checkedAt:number; exportAllowed:boolean};
export function routeThreeD(operation:ThreeDOperation, tripo:TripoCapacity, engines:FreeEngine[], now=Date.now()) {
    const fresh = now >= tripo.checkedAt && now-tripo.checkedAt <= 60_000;
    if(tripo.connected && tripo.freeEntitlement && tripo.exportAllowed && fresh &&
       tripo.credits!==null && Number.isFinite(tripo.credits) && tripo.requiredCredits!==null &&
       Number.isFinite(tripo.requiredCredits) && tripo.requiredCredits>=0 && tripo.credits>=tripo.requiredCredits)
        return {state:'ready' as const, provider:'tripo'};
    const engine=engines.find(e=>e.available && e.licenseApproved && e.operations.includes(operation));
    if(engine) return {state:'ready' as const, provider:engine.id};
    return {state:'waiting_for_capacity' as const, provider:null,
        reason:'No verified free provider can perform this operation. The project is retained; no paid fallback is allowed.'};
}
