import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {browserKey,browserTextChunks,createBrowserInputQueue,type BrowserCommand} from './browserInputQueue';
beforeEach(()=>vi.useFakeTimers());afterEach(()=>vi.useRealTimers());
it('queues typing behind an in-flight page refresh without losing or reordering input',async()=>{
    let release!:()=>void;const calls:BrowserCommand[]=[];
    const queue=createBrowserInputQueue(async command=>{calls.push(structuredClone(command));if(command.action==='frame')await new Promise<void>(resolve=>{release=resolve;});},vi.fn());
    const frame=queue.enqueue({action:'frame'});await vi.advanceTimersByTimeAsync(60);
    const click=queue.enqueue({action:'input',input:{type:'click',x:10,y:20}});
    const a=queue.enqueue({action:'input',input:{type:'text',text:'Hello'}}),b=queue.enqueue({action:'input',input:{type:'text',text:' world'}});
    const tab=queue.enqueue({action:'input',input:{type:'key',key:'Tab'}});
    const next=queue.enqueue({action:'input',input:{type:'text',text:'second field'}});
    expect(await queue.enqueue({action:'frame'})).toBe(false);release();await vi.runAllTimersAsync();
    expect(await Promise.all([frame,click,a,b,tab,next])).toEqual([true,true,true,true,true,true]);
    expect(calls.map(c=>c.input??c.action)).toEqual(['frame',{type:'click',x:10,y:20},{type:'text',text:'Hello world'},{type:'key',key:'Tab'},{type:'text',text:'second field'}]);
});
it('does not replay ambiguous writes or continue queued keystrokes after an error',async()=>{
    const execute=vi.fn().mockRejectedValue(Error('lost response')),queue=createBrowserInputQueue(execute,vi.fn());
    const first=queue.enqueue({action:'input',input:{type:'click',x:1,y:2}}),text=queue.enqueue({action:'input',input:{type:'text',text:'private text'}});
    await vi.runAllTimersAsync();expect(await first).toBe(false);expect(await text).toBe(false);expect(execute).toHaveBeenCalledTimes(1);expect(queue.busy).toBe(false);
});
it('allows a responsive burst while keeping sustained commands below the handoff rate limit',async()=>{
    const started:number[]=[],queue=createBrowserInputQueue(async()=>{started.push(Date.now());},vi.fn());
    const writes=Array.from({length:130},()=>queue.enqueue({action:'input',input:{type:'key',key:'ArrowRight'}}));
    await vi.runAllTimersAsync();await Promise.all(writes);
    expect(started).toHaveLength(130);expect(started[5]-started[0]).toBe(0);
    expect(started.slice(7).every((t,i)=>t-started[i+6]>=600)).toBe(true);
    expect(started.filter(t=>t-started[0]<60000).length).toBeLessThan(120);
});
it('coalesces wheel bursts without crossing clicks or reversing scroll direction',async()=>{
    const calls:BrowserCommand[]=[],queue=createBrowserInputQueue(async c=>{calls.push(structuredClone(c));},vi.fn());
    const writes=[100,150,-50].map(deltaY=>queue.enqueue({action:'input',input:{type:'scroll',deltaY}}));
    await vi.runAllTimersAsync();await Promise.all(writes);
    expect(calls.map(c=>c.input)).toEqual([{type:'scroll',deltaY:250},{type:'scroll',deltaY:-50}]);
});
it('discards pending input when its window closes',async()=>{
    const execute=vi.fn(),queue=createBrowserInputQueue(execute,vi.fn());const input=queue.enqueue({action:'input',input:{type:'text',text:'do not send'}});queue.dispose();
    await vi.runAllTimersAsync();expect(await input).toBe(false);expect(execute).not.toHaveBeenCalled();
});
it('maps printable text and editing keys without stealing paste or composition',()=>{
    const key=(key:string,extra={})=>browserKey({key,ctrlKey:false,metaKey:false,altKey:false,shiftKey:false,...extra});
    expect(key('A')).toEqual({type:'text',text:'A'});expect(key(' ')).toEqual({type:'text',text:' '});expect(key('ArrowLeft')).toEqual({type:'key',key:'ArrowLeft'});
    expect(key('a',{metaKey:true})).toEqual({type:'key',key:'Control+a'});expect(key('v',{ctrlKey:true})).toBeNull();expect(key('a',{isComposing:true})).toBeNull();
});
it('chunks pasted Unicode into worker-sized messages without breaking characters',()=>{
    const text='a'.repeat(999)+'😀'+'b'.repeat(1001),chunks=browserTextChunks(text);
    expect(chunks.join('')).toBe(text);expect(chunks.every(c=>c.length<=1000)).toBe(true);expect(chunks[1].startsWith('😀')).toBe(true);
});
