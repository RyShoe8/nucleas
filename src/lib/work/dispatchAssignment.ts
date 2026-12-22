import { createJob, runDesign } from '@/lib/jobs/jobs';
import { agreementBrief, type WorkAgreement } from '@/lib/work/agreements';
import { createResponsibility } from '@/lib/work/responsibilities';
import { startCodeChange } from '@/lib/building/builds';
import { readEngineSettings } from '@/lib/ai/engine/select';
import { linkWorkAssets } from '@/lib/work/resources';
import type { CompanyViewer } from '@/lib/companies/companyProfile';
import type { CreatedWork } from './submissions';
import type { ConfirmedUnderstanding } from '@/lib/jobs/designer';

/** What the person confirmed when giving the work: what Nucleas understood, and their one approval for the plan to start. */
export interface GivenWork { understanding?: ConfirmedUnderstanding; approve?: 'review' | 'automatic' }

export async function dispatchAssignment(viewer:CompanyViewer,companyId:string,agreement:WorkAgreement,sourceTurnId?:string,context='',defer?:(fn:()=>Promise<unknown>)=>void,given:GivenWork={}):Promise<CreatedWork>{
        await linkWorkAssets(viewer, companyId, agreement.assetIds);
        let created: CreatedWork;
        if (agreement.mode === 'ongoing') {
            const result = await createResponsibility(viewer, companyId, agreement, sourceTurnId);
            created = { kind: 'responsibility', id: result.id };
        } else if (agreement.mode === 'once' && ['engineering', 'design'].includes(agreement.role)) {
            const settings = await readEngineSettings(String(viewer.organizationId));
            const result = await startCodeChange(viewer, { sourceTurnId, companyId: companyId, request: agreementBrief(agreement)+(given.understanding?.brief && given.understanding.brief !== agreement.outcome ? `\n\nConfirmed brief: ${given.understanding.brief}` : '')+context, workAgreement: agreement, teamRole: agreement.role as 'engineering' | 'design', assignedMemberId: agreement.assignedMemberId, level: agreement.level ?? settings.defaultCostLevel });
            if (!result.ok) throw Error(result.message);
            created = { kind: 'build', id: result.build.id };
        } else {
            const result = await createJob(viewer, { sourceTurnId, companyId: companyId, request: agreementBrief(agreement)+context, teamRole: agreement.role, level: agreement.level, workAgreement: agreement, understanding: given.understanding, approve: given.approve, background: true });
            if (!result.ok) throw Error(result.error);
            if(defer)defer(() => runDesign(viewer, result.job.id));
            else await runDesign(viewer,result.job.id);
            created = { kind: 'job', id: result.job.id };
        }
    return created;
}
