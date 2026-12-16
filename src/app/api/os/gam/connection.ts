import {getCompanyProfile,type CompanyViewer} from '@/lib/companies/companyProfile';
import {ExternalResource,IntegrationConnection} from '@/lib/models/Integration';
export async function connection(v:CompanyViewer,companyId:string){
    if(!/^[a-f0-9]{24}$/.test(companyId))return;
    const profile=await getCompanyProfile(v,companyId);
    if(!profile)return;
    const filter={companyId,organizationId:v.organizationId,provider:'admanager'};
    const linked=await IntegrationConnection.findOne({...filter,status:'connected',planLimited:{$ne:true}}).select('_id revision').lean();
    if(!linked)return;
    const pins=await ExternalResource.find({...filter,resourceType:{$in:['network','site']}}).select('externalId').lean();
    const networks=new Set(pins.map(p=>new RegExp('^networks/(\\d+)(?:@'+companyId+'|/sites/\\d+)?$').exec(p.externalId)?.[1]));
    if(networks.size!==1||!Array.from(networks)[0])return;
    return {network:Array.from(networks)[0]!,profile,linked};
}
