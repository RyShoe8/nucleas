import {z} from 'zod';
export const productionOptionsSchema=z.object({
  aspect:z.enum(['landscape','portrait','square']).default('landscape'),
  duration:z.number().int().min(5).max(180).default(45),
  captions:z.boolean().default(true),
  captureUrls:z.array(z.string().url().max(2000)).max(3).optional(),
}).strict();
export type ProductionOptions=z.infer<typeof productionOptionsSchema>;
export const frameEvidenceSchema=z.object({time:z.number().min(0).max(1200),image:z.string().max(1_000_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/)}).strict();
export const mediaEvidenceSchema=z.object({
  id:z.string().regex(/^[a-f0-9]{24}$/),duration:z.number().min(0).max(1200),width:z.number().int().min(0).max(8192),height:z.number().int().min(0).max(8192),
  audioRole:z.enum(['narration','music','sound_effect']).optional(),
  frames:z.array(frameEvidenceSchema).max(4),audio:z.enum(['speech','silent','non_speech','unavailable','unchecked']),
  transcript:z.array(z.object({start:z.number().min(0),end:z.number().min(0),text:z.string().max(400)}).strict()).max(6000),
  warnings:z.array(z.string().max(300)).max(10),
}).strict().superRefine((value,ctx)=>{for(const part of value.transcript)if(part.end<=part.start||part.end>value.duration+.1)ctx.addIssue({code:'custom',message:'Speech timestamps must fit the source duration.'});});
export type MediaEvidence=z.infer<typeof mediaEvidenceSchema>;
export const cutSchema=z.object({mediaId:z.string().regex(/^[a-f0-9]{24}$/),start:z.number().min(0),duration:z.number().min(.5).max(180),reason:z.string().max(300)}).strict();
export const storySchema=z.object({hook:z.string().min(1).max(100),closing:z.string().min(1).max(120),summary:z.string().max(1200),cuts:z.array(cutSchema).min(1).max(20),audio:z.array(z.object({mediaId:z.string().regex(/^[a-f0-9]{24}$/),start:z.number().min(0),at:z.number().min(0),duration:z.number().min(.5).max(180),gainDb:z.number().min(-30).max(0)}).strict()).max(4).optional(),captions:z.boolean(),colour:z.string().regex(/^#[a-f0-9]{6}$/i),notes:z.array(z.string().max(300)).max(12)}).strict();
export type VideoStory=z.infer<typeof storySchema>;
export function validateStory(story:VideoStory,media:{id:string;duration:number;width?:number;height?:number}[],options:ProductionOptions){
  let total=0;for(const cut of story.cuts){const source=media.find(m=>m.id===cut.mediaId);if(!source||source.width===0||source.duration>0&&cut.start+cut.duration>source.duration+.05)throw Error('The edit refers to footage outside the observed source.');total+=cut.duration;}
  for(const bed of story.audio??[]){const source=media.find(m=>m.id===bed.mediaId);if(!source||bed.start+bed.duration>source.duration+.05||bed.at+bed.duration>total+4+.05)throw Error('Audio must fit its observed source and the edited video.');}
  if(total+4>options.duration+.1)throw Error('The edit plus opening and closing cards exceeds the requested duration.');
  if(options.captions&&!story.captions)throw Error('The requested captions are missing.');return story;
}
export function editedCaptions(story:VideoStory,media:MediaEvidence[],offset=2){
  const captions:{text:string;seconds:number;durationSeconds:number}[]=[];let cursor=offset;
  const append=(id:string,start:number,duration:number,at:number)=>{
    const source=media.find(m=>m.id===id);
    if(source?.audio==='non_speech'||source?.audioRole==='music'||source?.audioRole==='sound_effect')return;
    let group:typeof captions[number]|undefined;
    for(const part of media.find(m=>m.id===id)?.transcript??[]){
      // Only include fully heard words/phrases. Clipping a phrase must not subtitle omitted speech.
      if(part.start<start-.01||part.end>start+duration+.01)continue;
      const seconds=at+part.start-start,end=at+part.end-start;
      if(group&&(group.text.length+part.text.length>65||end-group.seconds>4||seconds-(group.seconds+group.durationSeconds)>.65)){captions.push(group);group=undefined;}
      group=group?{...group,text:`${group.text} ${part.text}`,durationSeconds:end-group.seconds}:{text:part.text,seconds,durationSeconds:end-seconds};
    }
    if(group)captions.push(group);
  };
  for(const cut of story.cuts){append(cut.mediaId,cut.start,cut.duration,cursor);cursor+=cut.duration;}
  for(const bed of story.audio??[])append(bed.mediaId,bed.start,bed.duration,bed.at);
  return captions.sort((a,b)=>a.seconds-b.seconds);
}
