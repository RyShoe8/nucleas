import {expect,it} from 'vitest';
import {learnedNavigation,type Run,type Evidence} from './workflow';
const control={key:'a'.repeat(64),kind:'Pane',scroll:0,on:null,selected:null,ops:['down'] as Evidence['move']['op'][]};
const objective={target:'b'.repeat(64),state:'visible' as const};
const run:Run={task:'Find totals',id:'now',objective,revision:0,status:'active',trace:[]};
const move={key:control.key,kind:control.kind,op:'down' as const};
const saved:Run={...run,id:'prior',status:'complete',trace:[{before:[control],move,after:[{...control,scroll:25},{...control,key:objective.target}]}]};
it('only recalls verified navigation on an identical screen for the same task',()=>{
    expect(learnedNavigation(run,[control],[saved])).toEqual(move);
    expect(learnedNavigation(run,[control,control],[saved])).toBeUndefined();
    expect(learnedNavigation(run,[{...control,scroll:1}],[saved])).toBeUndefined();
    expect(learnedNavigation({...run,task:'Another goal'},[control],[saved])).toBeUndefined();
    expect(learnedNavigation(run,[control],[{...saved,status:'paused'}])).toBeUndefined();
    expect(learnedNavigation(run,[control],[{...saved,trace:[{...saved.trace[0],after:[control]}]}])).toBeUndefined();
});
