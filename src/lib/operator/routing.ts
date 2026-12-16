// Choose an executor by capability before transferring any content.
// Once another executor has custody, a timeout cannot authorize a second send.
type Task =
    | {kind:'application';desktop:boolean}
    | {kind:'listing';intent:'fill'|'submit';chrome:'ready'|'absent'|'claimed'|'unknown';remote:boolean;retained?:boolean;uncertain?:boolean}
    | {kind:'scheduled';remote:boolean};
export function executionRoute(task:Task){
    if(task.kind==='application')return task.desktop?'desktop':'unavailable';
    if(task.kind==='scheduled')return task.remote?'worker':'unavailable';
    if(task.retained)return 'resume';
    if(task.uncertain)return 'verify';
    if(task.chrome==='claimed')return 'local-active';
    if(task.chrome==='unknown')return 'probe';
    if(task.chrome==='ready')return 'extension';
    return task.intent==='submit'&&task.remote?'worker':'setup';
}
