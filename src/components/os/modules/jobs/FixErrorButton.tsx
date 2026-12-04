'use client';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import type { ErrorTarget } from '@/lib/os/fixError';
export default function FixErrorButton({jobId,runId,deliveryId,opportunityId,error}:{jobId:string}&ErrorTarget){
 const wm=useWindowManager();
 return <button type="button" className="ui-button" onClick={()=>wm.open('assistant',{payload:{fixJobId:jobId,askId:crypto.randomUUID(),...(runId?{fixRunId:runId}:{}),...(deliveryId?{fixDeliveryId:deliveryId}:{}),...(opportunityId?{fixOpportunityId:opportunityId}:{}),...(error?{fixError:error.slice(0,1800)}:{})}})}>Fix Error</button>;
}
