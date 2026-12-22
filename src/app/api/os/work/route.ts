import {dispatchAssignment} from '@/lib/work/dispatchAssignment';
import {workAgreementSchema} from '@/lib/work/agreements';
import {completionChoice,confirmedUnderstanding} from '@/lib/work/given';
import {listResponsibilities} from '@/lib/work/responsibilities';
import { after, NextRequest, NextResponse } from 'next/server';
import { requireCompanyViewer } from '@/lib/companies/osRouteContext';
import { getCompanyProfile, isCompanyManager } from '@/lib/companies/companyProfile';
import { validateWorkOwner } from '@/lib/companies/teamSpecialists';
import { claimWorkDraft, finishWorkDraft, releaseWorkDraft } from '@/lib/work/submissions';
import { noStoreJson } from '@/lib/api/noStoreJson';
export const maxDuration = 800;
export async function GET(request: NextRequest) {
    const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
    return noStoreJson({ responsibilities: await listResponsibilities(viewer, request.nextUrl.searchParams.get('companyId') ?? undefined, request.nextUrl.searchParams.get('all') === '1') });
}
export async function POST(request: NextRequest) {
    const viewer = await requireCompanyViewer(request); if (viewer instanceof NextResponse) return viewer;
    if (!isCompanyManager(viewer)) return NextResponse.json({ error: 'Only managers can assign work.' }, { status: 403 });
    const body = await request.json().catch(() => ({}));
    let branch:Awaited<ReturnType<typeof import('@/lib/work/teamBatch').claimStep>>|undefined;
    if(body?.team){
        if(typeof body.companyId!=='string'||!(await getCompanyProfile(viewer,body.companyId)))return NextResponse.json({error:'Company unavailable.'},{status:404});
        const teams=await import('@/lib/work/teamBatch');
        try{
            if(body.team==='status')return NextResponse.json({batch:await teams.teamStatus(viewer,body.companyId)});
            if(body.team==='start')return NextResponse.json({batch:await teams.startTeam(viewer,body.companyId,body.key,body.steps,body.automatic===true)});
            if(body.team==='close'){await teams.closeTeam(viewer,body.companyId,body.id);return NextResponse.json({closed:true});}
            if(body.team!=='assign'||body.draftTurnId)throw Error('Invalid team request.');
            branch=await teams.claimStep(viewer,body.companyId,body.id,body.index);
        }catch(e){return NextResponse.json({error:e instanceof Error?e.message:'Could not prepare the team.'},{status:409});}
    }
    const parsed = workAgreementSchema.safeParse(branch?.agreement??body.agreement);
    if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid agreement.' }, { status: 400 });
    if (typeof body.companyId !== 'string' || !(await getCompanyProfile(viewer, body.companyId))) return NextResponse.json({ error: 'Company not found.' }, { status: 404 });
    try { await validateWorkOwner(viewer, body.companyId, parsed.data.role, parsed.data.assignedMemberId); }
    catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
    const sourceTurnId = branch?branch.id:typeof body.draftTurnId === 'string' ? body.draftTurnId : undefined;
    let token: string | undefined;
    try {
        if (sourceTurnId && !branch) {
            const claim = await claimWorkDraft(viewer, sourceTurnId, body.companyId);
            if (claim.created) return NextResponse.json({ created: claim.created });
            token = claim.token;
        }
        const created=await dispatchAssignment(viewer,body.companyId,parsed.data,sourceTurnId,branch?.context,fn=>after(async()=>{await fn()}),
            branch?{approve:'review'}:{understanding:confirmedUnderstanding(body.understanding),approve:completionChoice(body.approve)});
        if (sourceTurnId && token) await finishWorkDraft(viewer, sourceTurnId, token, created);
        return NextResponse.json({ created });
    } catch (e) {
        if (sourceTurnId && token) await releaseWorkDraft(viewer, sourceTurnId, token);
        return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not prepare work.' }, { status: 400 });
    }
}
