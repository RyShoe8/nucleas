import 'server-only';
import {createHash,randomBytes} from 'node:crypto';
import {z} from 'zod';
import {ThreeDAccount,ThreeDOAuthState} from '@/lib/models/ThreeDAccount';
import {sealSecret,openSecret} from '@/lib/security/secretBox';
import type {CompanyViewer} from '@/lib/companies/companyProfile';

const auth='https://oauth.tripo3d.ai/oauth2';
const resource='https://msapi.tripo3d.ai/mcp';
const scopes='offline_access asset:read asset:download asset:upload asset:create asset:edit task:read task:cancel';
const purpose='three-d:tripo';
const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
const tokenSchema=z.object({access_token:z.string().min(1).max(16000),refresh_token:z.string().max(16000).optional(),expires_in:z.number().positive().max(31536000).optional(),token_type:z.string().refine(v=>v.toLowerCase()==='bearer')});
async function jsonRequest(url:string,init:RequestInit){
    const response=await fetch(url,{...init,redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000)});
    if(!response.ok){await response.body?.cancel();throw Error(`Tripo authorization returned HTTP ${response.status}. Reconnect your account.`);}
    const reader=response.body?.getReader();if(!reader)throw Error('Tripo returned an empty response.');
    let size=0;const chunks:Uint8Array[]=[];
    while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>64000){await reader.cancel();throw Error('Tripo authorization response was too large.');}chunks.push(value);}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function tripoCallback(origin:string){
    const allowed=['https://nucleas.app','https://os.nucleas.app'];
    if(process.env.NODE_ENV!=='production')allowed.push('http://localhost:3000','http://os.localhost:3000');
    if(!allowed.includes(origin))throw Error('Unsupported OAuth callback origin.');
    return `${origin}/api/os/three-d/tripo/callback`;
}
export async function startTripoOAuth(viewer:CompanyViewer,origin:string){
    const redirect=tripoCallback(origin);
    const registration=z.object({client_id:z.string().min(1).max(1000)}).parse(await jsonRequest(`${auth}/register`,{
        method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({client_name:'Nucleas 3D Studio',redirect_uris:[redirect],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none'}),
    }));
    const state=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');
    await ThreeDOAuthState.create({digest:digest(state),organizationId:viewer.organizationId,userId:viewer.userId,
        sealed:sealSecret(purpose,JSON.stringify({clientId:registration.client_id,verifier,redirect})),expiresAt:new Date(Date.now()+600000)});
    const url=new URL(`${auth}/auth`);
    url.search=new URLSearchParams({client_id:registration.client_id,redirect_uri:redirect,response_type:'code',scope:scopes,state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',resource}).toString();
    return url.toString();
}
export async function finishTripoOAuth(viewer:CompanyViewer,state:string,code:string){
    if(!/^[A-Za-z0-9_-]{43}$/.test(state)||!code||code.length>8000)throw Error('Invalid OAuth callback.');
    const pending=await ThreeDOAuthState.findOneAndDelete({digest:digest(state),organizationId:viewer.organizationId,userId:viewer.userId,expiresAt:{$gt:new Date()}}).select('+sealed');
    if(!pending)throw Error('This sign-in expired or was already used. Start again from 3D Studio.');
    const {clientId,verifier,redirect}=JSON.parse(openSecret(purpose,pending.sealed));
    const token=tokenSchema.parse(await jsonRequest(`${auth}/token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,client_id:clientId,redirect_uri:redirect,code_verifier:verifier,resource})}));
    await ThreeDAccount.findOneAndUpdate({organizationId:viewer.organizationId,userId:viewer.userId,provider:'tripo'},{$set:{sealed:sealSecret(purpose,JSON.stringify({...token,clientId})),connectedAt:new Date(),expiresAt:new Date(Date.now()+(token.expires_in??3600)*1000)}},{upsert:true});
}

/** Refresh is serialized per personal account so rotated refresh tokens cannot race. */
export async function tripoAccessToken(viewer:CompanyViewer){
    const scope={organizationId:viewer.organizationId,userId:viewer.userId,provider:'tripo'};
    const account=await ThreeDAccount.findOne(scope).select('+sealed').lean();if(!account)throw Error('Connect your Tripo account first.');
    const saved=JSON.parse(openSecret(purpose,account.sealed));
    if(account.expiresAt && account.expiresAt.getTime()>Date.now()+60000)return tokenSchema.parse(saved).access_token;
    if(!saved.refresh_token)throw Error('Tripo authorization expired. Reconnect your account.');
    const lease=randomBytes(16).toString('hex');
    const locked=await ThreeDAccount.updateOne({...scope,sealed:account.sealed,$or:[{refreshUntil:{$exists:false}},{refreshUntil:{$lte:new Date()}}]},{$set:{refreshLease:lease,refreshUntil:new Date(Date.now()+45000)}});
    if(!locked.matchedCount)throw Error('Tripo authorization is being refreshed. Try again shortly.');
    try{
        const token=tokenSchema.parse(await jsonRequest(`${auth}/token`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'refresh_token',refresh_token:saved.refresh_token,client_id:saved.clientId,resource})}));
        const updated=await ThreeDAccount.updateOne({...scope,sealed:account.sealed,refreshLease:lease},{$set:{sealed:sealSecret(purpose,JSON.stringify({...token,refresh_token:token.refresh_token??saved.refresh_token,clientId:saved.clientId})),expiresAt:new Date(Date.now()+(token.expires_in??3600)*1000)},$unset:{refreshLease:1,refreshUntil:1}});
        if(!updated.matchedCount)throw Error('Tripo connection changed. Refresh its status.');
        return token.access_token;
    }finally{await ThreeDAccount.updateOne({...scope,refreshLease:lease},{$unset:{refreshLease:1,refreshUntil:1}});}
}
export async function disconnectTripo(viewer:CompanyViewer){
    const scope={organizationId:viewer.organizationId,userId:viewer.userId,provider:'tripo'};
    const account=await ThreeDAccount.findOne(scope).select('+sealed').lean();if(!account)return {disconnected:true,revoked:true};
    const saved=JSON.parse(openSecret(purpose,account.sealed));let revoked=false;
    try{const response=await fetch(`${auth}/revoke`,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:saved.refresh_token??saved.access_token,token_type_hint:saved.refresh_token?'refresh_token':'access_token',client_id:saved.clientId})});revoked=response.ok;await response.body?.cancel();}catch{/* Local removal must still be possible while the provider is unavailable. */}
    await ThreeDAccount.deleteOne({...scope,sealed:account.sealed});
    return {disconnected:true,revoked};
}
