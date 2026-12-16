import {NextRequest,NextResponse} from 'next/server';
import {requireCompanyViewer} from '@/lib/companies/osRouteContext';
import {getCompanyProfile,listCompanyProfiles} from '@/lib/companies/companyProfile';
import {selectModel} from '@/lib/ai/engine/select';
import {OperatorApproval,approvalId,visionPolicy} from '@/lib/operator/visionPolicy';
import {digest} from '@/lib/operator/controller';
import User from '@/lib/models/User';

function reply(data:unknown,status=200){return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}});}
async function settings(req:NextRequest){
    const viewer=await requireCompanyViewer(req);
    if(viewer instanceof NextResponse)return viewer;
    if(viewer.role!=='Administrator'&&!await User.exists({_id:viewer.userId,isAdmin:true}))return reply({error:'Administrator access required.'},403);
    const companyId=req.nextUrl.searchParams.get('company')??undefined;
    if(companyId!==undefined&&(!/^[a-f\d]{24}$/i.test(companyId)||!await getCompanyProfile(viewer,companyId)))return reply({error:'Company unavailable.'},404);
    const scope={organizationId:String(viewer.organizationId),companyId};
    const id=approvalId(scope);
    const policy=await visionPolicy(scope);
    const pick=await selectModel(scope.organizationId,'vision','free').catch(()=>null);
    const choice=pick?.primary;
    const allowed=(process.env.NUCLEAS_OPERATOR_VISION_PROFILES||'').split(',').map(x=>x.trim()).filter(Boolean);
    const available=choice?.free&&(!allowed.length||allowed.includes(choice.profileId))?choice:null;
    const key=available?digest([id,available.profileId,available.model]):null;
    if(req.method==='POST'){
        if(policy.managed)return reply({error:'Managed by deployment settings.'},409);
        const body=await req.json().catch(()=>null);
        if(body?.enabled===false)await OperatorApproval.deleteOne({_id:id});
        else if(body?.enabled===true&&available&&body.key===key){
            await OperatorApproval.updateOne({_id:id},{$set:{model:available.model,profileId:available.profileId,approvedBy:String(viewer.userId)}},{upsert:true});
        }else return reply({error:'The available route changed. Refresh before approving.'},409);
    }
    const current=req.method==='POST'?await visionPolicy(scope):policy;
    const approved=!!available&&current.profiles.includes(available.profileId)&&(!current.model||current.model===available.model);
    return reply({managed:current.managed,approved,configured:!!current.profiles.length,mode:current.mode,key,
        choice:available?available.label+' · '+available.model:null,
        ...(!companyId?{companies:(await listCompanyProfiles(viewer)).map(c=>({id:c.id,name:c.name}))}:{})});
}
export const GET=settings;
export const POST=settings;
