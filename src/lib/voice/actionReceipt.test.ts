import {expect,it,vi} from 'vitest';
import {actionReceipt,observeAction} from './actionReceipt';
it('binds receipts only to the handler activated by this command',async()=>{
    let complete=actionReceipt();
    const receipt=observeAction(()=>{complete=actionReceipt();});
    actionReceipt()({success:true,message:'Unrelated'});
    complete({success:false,message:'Not saved'});
    await expect(receipt).resolves.toEqual({success:false,message:'Not saved'});
    expect(observeAction(()=>{})).toBeUndefined();
});
it('a missing response remains unconfirmed and does not retry',async()=>{
    vi.useFakeTimers();
    try{
        const dispatch=vi.fn(()=>{actionReceipt()});
        const receipt=observeAction(dispatch);
        vi.advanceTimersByTime(21000);
        await expect(receipt).resolves.toMatchObject({success:false});
        expect(dispatch).toHaveBeenCalledTimes(1);
    }finally{vi.useRealTimers()}
});
