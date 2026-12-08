import type {PublicForm} from './publicForm';

/** Authorize only the observed component and its selected method, never a generic RPC endpoint. */
export function matchesReactiveAction(form:PublicForm, body:string|undefined):boolean {
    if(!form.transport)return true;
    try {
        if(!body||body.length>1_000_000)return false;
        const data=JSON.parse(body);
        if(!Array.isArray(data.components)||data.components.length!==1)return false;
        const component=data.components[0],snapshot=JSON.parse(component.snapshot);
        const button=form.buttons?.find(b=>b.selector===form.button);
        const method=button?.transportMethod ?? form.transport.method;
        return snapshot.memo?.id===form.transport.componentId && /^[A-Za-z_][A-Za-z0-9_]*$/.test(method)
            && Array.isArray(component.calls)&&component.calls.length===1
            && component.calls[0].method===method&&Array.isArray(component.calls[0].params)&&component.calls[0].params.length===0;
    }catch{return false;}
}

export function matchesReactiveLookup(scope:{componentId:string;field?:string;value?:string;method?:string;params?:unknown[]},body:string|undefined):boolean {
    try {
        if(!body||body.length>1_000_000)return false;
        const data=JSON.parse(body);if(data.components?.length!==1)return false;
        const component=data.components[0],snapshot=JSON.parse(component.snapshot);
        if(snapshot.memo?.id!==scope.componentId)return false;
        const updates=Object.entries(component.updates??{}),calls=component.calls;
        if(!Array.isArray(calls))return false;
        return scope.field ? calls.length===0&&updates.length===1&&updates[0][0]===scope.field&&updates[0][1]===scope.value
            : updates.length===0&&calls.length===1&&calls[0].method===scope.method&&JSON.stringify(calls[0].params)===JSON.stringify(scope.params);
    }catch{return false;}
}
