import type {DesktopFrame,DesktopRequest} from './desktop';
import {viewKey,action,allowed,learnedNavigation,observe,resolve,verified,type Run,type Tool} from './workflow';

export async function execute(start:Run,app:string,io:{
    bridge:(req:DesktopRequest)=>Promise<DesktopFrame>;
    save:(cmd:object)=>Promise<Run>;
    propose:(frame:DesktopFrame,previous:string[])=>Promise<{index:number;action:string}|null>;
    display:(frame:DesktopFrame)=>void;
    signal:AbortSignal;
    tool?:Tool;
    history?:Run[];
}){
    let run=start,credits=0;
    const previous:string[]=start.trace.map(t=>resolve(t.before,t.move)+' '+t.move.op);
    const guard=()=>io.signal.throwIfAborted();
    async function inspect(){
        guard();
        const frame=await io.bridge({mode:'inspect'});
        guard();
        if(frame?.app?.toLowerCase()!==app)throw Error('Select the original application to check this task.');
        io.display(frame);
        return frame;
    }
    async function update(cmd:object){
        guard();
        run=await io.save({...cmd,id:run.id,revision:run.revision});
        guard();
        return run;
    }
    const pause=(reason:string)=>update({type:'pause',reason});
    let current=await inspect();
    let before=await observe(current);
    await update({type:'observe',after:before});
    while(run.status==='active'){
        if(run.trace.length>=24)return pause('Step limit reached');
        let move=io.tool?.steps[run.trace.length];
        if(run.toolId){
            if(io.tool?.views&&io.tool.views[run.trace.length]!==await viewKey(before))return pause('Tool no longer matches');
            if(!move||!io.tool?.active||io.tool.id!==run.toolId||resolve(before,move)<0)return pause('Tool no longer matches');
        }else{
            const op=({visible:null,checked:'check',unchecked:'uncheck',expanded:'expand',collapsed:'collapse',selected:'select'} as const)[run.objective.state];
            const targets=before.filter(c=>c.key===run.objective.target);
            if(targets.length>1)return pause('Control ambiguous or repeated');
            const learned=learnedNavigation(run,before,io.history??[]);
            if(learned){
                move=learned;
            }else if(op&&targets.length===1&&targets[0].ops.includes(op)){
                move={key:targets[0].key,kind:targets[0].kind,op};
            }else{
                guard();
                const proposal=await io.propose(current,previous.slice(-6));
                const parsed=action.safeParse(proposal?.action);
                const c=proposal&&before[proposal.index];
                if(!c||!parsed.success)return pause('No supported step');
                move={key:c.key,kind:c.kind,op:parsed.data};
            }
        }
        const index=resolve(before,move);
        if(index<0||!allowed(run,before,move))return pause('Control ambiguous or repeated');
        const navigate=['up','down','expand'].includes(move.op);
        if(navigate&&!credits){
            guard();
            if((await io.bridge({mode:'navigate'}))?.cancelled)return pause('Approval declined');
            credits=3;
        }
        credits=navigate?credits-1:0;
        await update({type:'reserve',move,before});
        guard();
        const result=await io.bridge({mode:'act',navigate,id:current.controls[index].id,layout:current.layout,action:move.op});
        if(result?.cancelled)return pause('interrupted' in result && result.interrupted ? 'User took control' : 'Approval declined');
        previous.push(index+' '+move.op);
        let after;
        for(let retry=0;retry<3;retry++){
            if(retry)await new Promise(r=>setTimeout(r,300*retry));
            current=await inspect();
            after=await observe(current);
            if(verified({before,move,after}))break;
        }
        if(!after)throw Error('Inspect the original window again.');
        await update({type:'observe',after});
        before=after;
    }
    return run;
}
