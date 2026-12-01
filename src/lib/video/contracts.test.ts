import {describe,it,expect} from 'vitest';
import {validateVideoEdits,videoExtension} from './contracts';
describe('bounded video commands',()=>{
  const edit=(command:string,params:Record<string,unknown>)=>[{command,params,reason:'Improve the actual timeline'}];
  it('allows observed timeline edits and motion text without arbitrary scripts or paths',()=>{
    expect(validateVideoEdits('filmcraft',edit('timeline.place',{item:12,seconds:3,duration:{seconds:8}}))).toHaveLength(1);
    expect(validateVideoEdits('effectcraft',edit('layer.newText',{text:'Play tonight',size:60}))).toHaveLength(1);
    expect(validateVideoEdits('effectcraft',edit('keys.set',{path:'transform/opacity',time:1,value:100}))).toHaveLength(1);
    expect(()=>validateVideoEdits('effectcraft',edit('keys.set',{path:'/files/secret',time:1,value:100}))).toThrow();
    for(const command of ['file.import','script.run','file.exportMedia','renderQueue.render'])expect(()=>validateVideoEdits('filmcraft',edit(command,{}))).toThrow();
    for(const params of [{path:'C:\\secret'},{settings:{expression:'fetch(...)'}},{width:1000000},{fps:240}])expect(()=>validateVideoEdits('filmcraft',edit('file.newSequence',params))).toThrow();
  });
  it('accepts supported media, rejects scripts and limits command batches',()=>{
    expect(videoExtension('Gameplay.WEBM')).toBe('webm');expect(()=>videoExtension('program.js')).toThrow();
    expect(()=>validateVideoEdits('filmcraft',Array(33).fill(edit('captions.add',{text:'Caption'})[0]))).toThrow();
  });
});
