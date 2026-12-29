/** Single text response only. Allow a token per UTF8 byte plus framing,
 * cache writes and a price margin. Never shrink a hold for an unknown tariff. */
export function decisionReservation(bytes:number,output:number,inputRate:number|null,outputRate:number|null):number|null {
    if (!inputRate || !outputRate || ![bytes,output,inputRate,outputRate].every(v=>Number.isSafeInteger(v)&&v>0)
        || bytes>64000 || output>8192) return null;
    const estimate=Math.ceil(((bytes+2048)*inputRate*2+output*outputRate*2)/1_000_000);
    return Number.isSafeInteger(estimate)&&estimate>0 ? estimate : null;
}
