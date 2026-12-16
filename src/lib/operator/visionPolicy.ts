import 'server-only';
import mongoose,{Schema,type Model} from 'mongoose';
import {operatorMode,type Scope,type Mode} from './controller';

// Each scope is opt-in. A browser approval permits observation only.
// An explicit deployment policy takes precedence over UI settings.
interface Approval {
    _id:string;
    profileId:string;
    model:string;
    approvedBy:string;
}
const schema=new Schema<Approval>({_id:String,profileId:{type:String,required:true},model:{type:String,required:true},approvedBy:{type:String,required:true}},{timestamps:true});
export const OperatorApproval=(mongoose.models.OperatorApproval as Model<Approval>)||mongoose.model<Approval>('OperatorApproval',schema);
export const approvalId=(scope:Scope)=>scope.organizationId+':'+(scope.companyId||'desktop');

export type VisionPolicy={mode:Mode;profiles:string[];model?:string;managed:boolean};
export async function visionPolicy(scope:Scope):Promise<VisionPolicy>{
    const off:VisionPolicy={mode:'off',profiles:[],managed:false};
    if(process.env.NUCLEAS_OPERATOR_DISABLED==='1')return {...off,managed:true};
    const profiles=(process.env.NUCLEAS_OPERATOR_VISION_PROFILES??'').split(',').map(s=>s.trim()).filter(Boolean);
    if(scope.companyId&&process.env.NUCLEAS_OPERATOR_PILOTS){
        const mode=operatorMode(scope);
        return {mode,profiles:mode==='off'?[]:profiles,managed:true};
    }
    if(!scope.companyId&&profiles.length)return {mode:'observe',profiles,managed:true};
    if(!/^[a-f\d]{24}$/i.test(scope.organizationId)||mongoose.connection.readyState!==1)return off;
    const approved=await OperatorApproval.findById(approvalId(scope)).maxTimeMS(1200).lean().catch(()=>null);
    if(!approved?.model||!approved.profileId||profiles.length&&!profiles.includes(approved.profileId))return off;
    return {mode:'observe',profiles:[approved.profileId],model:approved.model,managed:false};
}
