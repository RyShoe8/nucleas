/** Independently reversible by company. "*" includes all tenants. A configured
 * list fails closed when the caller cannot establish company scope. */
export function reliabilityEnabled(feature:'MENUS'|'BUDGET'|'RESUME'|'LEARNING'|'SPOTLIGHT'|'PLANNING'|'LAUNCH'|'EXACT_FIELDS',companyId?:string) {
    const configured=process.env['NUCLEAS_RELIABILITY_'+feature]?.trim();
    if(!configured)return ['MENUS','BUDGET','RESUME'].includes(feature);
    if(configured==='off')return false;
    return configured==='*' || (!!companyId && configured.split(',').map(id=>id.trim()).includes(companyId));
}
