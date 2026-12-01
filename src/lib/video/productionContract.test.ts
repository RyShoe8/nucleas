import {expect,it} from 'vitest';
import {editedCaptions,validateStory,mediaEvidenceSchema,type VideoStory,type MediaEvidence} from './productionContract';
const id='a'.repeat(24),story:VideoStory={hook:'Welcome',closing:'Learn more',summary:'Verified footage',cuts:[{mediaId:id,start:2,duration:4,reason:'Clear demonstration'}],captions:true,colour:'#008866',notes:[]};
const media:MediaEvidence={id,duration:10,width:1280,height:720,frames:[],audio:'speech',transcript:[{start:1,end:3,text:'A real example'},{start:4,end:5,text:'The next step'},{start:7,end:8,text:'Not selected'}],warnings:[]};
it('maps only fully included speech through cuts without captioning omitted words',()=>{expect(editedCaptions(story,[media])).toEqual([{text:'The next step',seconds:4,durationSeconds:1}]);});
it('groups timed words after cutting and maps imported narration separately',()=>{const words={...media,transcript:[{start:1,end:1.5,text:'Omitted'},{start:2,end:2.3,text:'Actual'},{start:2.4,end:2.9,text:'speech'}]};expect(editedCaptions(story,[words])[0]).toMatchObject({text:'Actual speech',seconds:2});expect(editedCaptions(story,[words])[0].durationSeconds).toBeCloseTo(.9);expect(editedCaptions({...story,cuts:[],audio:[{mediaId:id,start:2,at:5,duration:1,gainDb:-3}]},[words])[0].seconds).toBe(5);});
it('rejects fabricated source IDs, out-of-range cuts and duration overflow including cards',()=>{
 expect(()=>validateStory({...story,cuts:[{...story.cuts[0],mediaId:'b'.repeat(24)}]},[media],{aspect:'landscape',duration:8,captions:true})).toThrow(/outside/);
 expect(()=>validateStory({...story,cuts:[{...story.cuts[0],start:9}]},[media],{aspect:'landscape',duration:8,captions:true})).toThrow(/outside/);
 expect(()=>validateStory(story,[media],{aspect:'landscape',duration:7,captions:true})).toThrow(/duration/);
 expect(()=>validateStory({...story,captions:false},[media],{aspect:'landscape',duration:8,captions:true})).toThrow(/captions/);
});
it('rejects invalid transcript times before they can enter shared evidence',()=>{expect(mediaEvidenceSchema.safeParse({...media,transcript:[{start:8,end:7,text:'invalid'}]}).success).toBe(false);});
it('never captions generated music or effects even if an old transcription exists',()=>{
 expect(editedCaptions(story,[{...media,audioRole:'music'}])).toEqual([]);
 expect(editedCaptions(story,[{...media,audio:'non_speech',audioRole:'sound_effect'}])).toEqual([]);
});
