import {it,expect} from 'vitest';
import {executionRoute} from './routing';

it('preserves custody and reserves remote fallback for eligible submissions',()=>{
    const task={kind:'listing',intent:'submit',chrome:'absent',remote:true} as const;
    expect(executionRoute(task)).toBe('worker');
    expect(executionRoute({...task,intent:'fill'})).toBe('setup');
    expect(executionRoute({...task,remote:false})).toBe('setup');
    expect(executionRoute({...task,chrome:'ready'})).toBe('extension');
    expect(executionRoute({...task,chrome:'unknown'})).toBe('probe');
    expect(executionRoute({...task,chrome:'claimed'})).toBe('local-active');
    expect(executionRoute({...task,uncertain:true})).toBe('verify');
    expect(executionRoute({...task,retained:true,uncertain:true})).toBe('resume');
});
it('keeps Windows applications local and unattended sessions on the worker',()=>{
    expect(executionRoute({kind:'application',desktop:true})).toBe('desktop');
    expect(executionRoute({kind:'application',desktop:false})).toBe('unavailable');
    expect(executionRoute({kind:'scheduled',remote:true})).toBe('worker');
    expect(executionRoute({kind:'scheduled',remote:false})).toBe('unavailable');
});
