import type {CompanyViewer} from '@/lib/companies/companyProfile';
import {TEAM} from '@/lib/companies/teamRoles';
import {teammateNames} from '@/lib/companies/teammates';
import {CompanyTeam} from '@/lib/models/CompanyTeam';
export async function members(viewer:CompanyViewer,companyId:string){
    const rows=await CompanyTeam.find({organizationId:viewer.organizationId,companyId}).select('active displayName identityName role remit specialists').lean();
    const names=await teammateNames(viewer.organizationId);
    return rows.flatMap(r=>{
        if(!TEAM[r.role]?.active)return [];
        const name=TEAM[r.role].name;
        const primary={primary:true,id:String(r._id),name:r.displayName||names[r.role]||r.identityName||name,role:r.role,remit:r.remit};
        return [...(r.active!==true?[]:[primary]),...(r.specialists??[]).filter(s=>s.active!==false).map(s=>({...primary,primary:false,id:String(s._id),name:s.displayName,remit:s.remit}))];
    });
}
