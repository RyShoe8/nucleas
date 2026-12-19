export type ActionReceipt={success:boolean;message:string};
type Report=(result:ActionReceipt)=>void;
let register:((receipt:Promise<ActionReceipt>)=>void)|undefined;

/** Capture only handlers invoked synchronously by this control. Background work and
 * subsequent actions cannot supply the receipt for an unrelated voice command. */
export function observeAction(dispatch:()=>void){
    const previous=register;
    let receipt:Promise<ActionReceipt>|undefined;
    register=pending=>{receipt??=pending};
    try{dispatch();return receipt}
    finally{register=previous}
}

/** Call before the first await in an action handler. Manual clicks have no waiter. */
export function actionReceipt():Report{
    if(!register)return ()=>{};
    let report!:Report;
    register(new Promise<ActionReceipt>(resolve=>{
        const timeout=setTimeout(()=>resolve({success:false,message:'Still unconfirmed. Check the result before trying again.'}),20000);
        report=result=>{clearTimeout(timeout);resolve(result)};
    }));
    return report;
}
