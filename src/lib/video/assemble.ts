import {editorSnapshot,type CraftApi} from './client';
import {editedCaptions,type MediaEvidence,type ProductionOptions,type VideoStory} from './productionContract';
import {bumperName,type BumperPart} from './bumperAssets';
import {loadPlayBoundBumpers} from './bumpers';
const TICKS=254016000000;
/** Compile a reviewed story to real editor commands; IDs are read from the imported project. */
export async function assembleStory(api:CraftApi,story:VideoStory,evidence:MediaEvidence[],options:ProductionOptions,playBoundBrand=false){
  const [width,height]=options.aspect==='portrait'?[1080,1920]:options.aspect==='square'?[1080,1080]:[1920,1080];
  await api.execute('file.newSequence',{name:'Produced edit',width,height,fps:30});
  const snapshot=async()=>JSON.parse(await(await editorSnapshot(api,'filmcraft')).text());
  if(playBoundBrand)await loadPlayBoundBumpers(api,[bumperName('intro',options.aspect),bumperName('outro',options.aspect)]);
  const initial=await snapshot();
  const mediaItems=Object.values(initial.project.items) as {id:number;name:string;kind:{Footage?:{path?:string}}}[];
  const clips=async()=>{const p=await snapshot();return p.project.items[String(p.view.active_sequence)].kind.Sequence.video_tracks.flatMap((t:{items:{id:number;start:number}[]})=>t.items) as {id:number;start:number}[];};
  const card=async(text:string,start:number)=>{
    const time=Math.round(start*TICKS),before=new Set((await clips()).map(c=>c.id));
    await api.execute('graphics.newShape',{shape:'rectangle',position:[width/2,height/2],size:[width,height],seconds:2,time,track:1});
    const background=(await clips()).find(c=>!before.has(c.id));if(!background)throw Error('Title background could not be created.');
    await api.execute('graphics.set',{clip:background.id,layer:0,props:{fill_color:'#101a24',stroke:false}});
    await api.execute('graphics.newShape',{shape:'rectangle',clip:background.id,position:[width*.15,height*.24],size:[width*.1,height*.012]});
    await api.execute('graphics.set',{clip:background.id,layer:1,props:{fill_color:story.colour,stroke:false}});
    const existing=new Set((await clips()).map(c=>c.id));
    await api.execute('graphics.newText',{text,position:[width*.1,height*.32],box:[width*.8,height*.5],size:options.aspect==='portrait'?72:64,seconds:2,time,track:2,newClip:true});
    const title=(await clips()).find(c=>!existing.has(c.id));if(!title)throw Error('Title could not be created.');
    await api.execute('graphics.set',{clip:title.id,layer:0,props:{fill_color:'#f7fafc',font_style:'Bold'}});
    await api.execute('graphics.set',{clip:title.id,layer:0,props:{opacity:0,position:[width*.1,height*.35]},time,keyframe:true});
    await api.execute('graphics.set',{clip:title.id,layer:0,props:{opacity:100,position:[width*.1,height*.32]},time:time+Math.round(.3*TICKS),keyframe:true});
  };
  const bookend=async(part:BumperPart,text:string,start:number)=>{
    if(!playBoundBrand)return card(text,start);
    const name=bumperName(part,options.aspect);
    const item=mediaItems.find(m=>m.name===name||m.kind.Footage?.path?.endsWith('/'+name));
    if(!item)throw Error('Could not place the PlayBound '+part+'.');
    await api.execute('timeline.place',{item:item.id,track:'V1',audioTrack:'A1',seconds:start,duration:{seconds:2},matchSequence:false});
  };
  await bookend('intro',story.hook,0);let cursor=2;
  for(const cut of story.cuts){
    const item=mediaItems.find(m=>m.kind.Footage?.path?.includes(cut.mediaId)||m.name.includes(cut.mediaId));if(!item)throw Error(`Imported footage ${cut.mediaId} was not found in the editor.`);
    await api.execute('timeline.place',{item:item.id,track:'V1',audioTrack:'A1',seconds:cursor,sourceIn:{seconds:cut.start},duration:{seconds:cut.duration},matchSequence:false});
    const project=await snapshot();const sequence=project.project.items[String(project.view.active_sequence)]?.kind.Sequence;
    const clip=sequence?.video_tracks?.flatMap((t:{items:unknown[]})=>t.items).find((c:{item:number;start:number})=>c.item===item.id&&Math.abs(c.start-cursor*TICKS)<100);
    const media=evidence.find(e=>e.id===cut.mediaId);
    if(clip&&media?.width&&media.height){await api.execute('effects.setParam',{clip:clip.id,effect:'motion',param:'position',value:[width/2,height/2]});await api.execute('effects.setParam',{clip:clip.id,effect:'motion',param:'scale',value:Math.min(width/media.width,height/media.height)*100});}
    if(clip)await api.execute('sequence.applyVideoTransition',{clip:clip.id,effect:'cross_dissolve',frames:Math.min(10,Math.floor(cut.duration*15)),edge:'in',align:'start'});
    cursor+=cut.duration;
  }
  await bookend('outro',story.closing,cursor);
  for(const [audioIndex,bed] of (story.audio??[]).entries()){
    const item=mediaItems.find(m=>m.kind.Footage?.path?.includes(bed.mediaId)||m.name.includes(bed.mediaId));if(!item)throw Error('The planned audio source was not imported.');
    await api.execute('timeline.place',{item:item.id,track:`A${audioIndex+2}`,seconds:bed.at,sourceIn:{seconds:bed.start},duration:{seconds:bed.duration},matchSequence:false});
    const p=await snapshot();const sequence=p.project.items[String(p.view.active_sequence)].kind.Sequence;
    const clip=sequence.audio_tracks.flatMap((t:{items:{id:number;item:number;start:number}[]})=>t.items).find((c:{item:number;start:number})=>c.item===item.id&&Math.abs(c.start-bed.at*TICKS)<100);
    if(!clip)throw Error('Audio could not be placed in the timeline.');
    await api.execute('clip.audioGain',{clips:[clip.id],mode:'set',db:evidence.find(e=>e.id===bed.mediaId)?.audioRole==='music'&&evidence.some(e=>e.audioRole==='narration')?Math.min(-14,bed.gainDb):bed.gainDb});
    for(const edge of ['in','out'])await api.execute('sequence.applyAudioTransition',{clip:clip.id,effect:'constant_power',frames:Math.min(10,Math.floor(bed.duration*15)),edge,align:edge==='in'?'start':'end'});
  }
  if(story.captions){
    const captions=editedCaptions(story,evidence);
    for(const caption of captions)await api.execute('captions.add',caption);
    if(captions.length)await api.execute('captions.setStyle',{track:'C1',font:'Inter',fontStyle:'SemiBold',size:options.aspect==='portrait'?30:42,color:'#ffffff',background:true,backgroundColor:'#101a24df',align:'center',anchor:'bottom',margin:.12,lineSpacing:1.15,outline:1.5,outlineColor:'#101a24'});
  }
  return editorSnapshot(api,'filmcraft');
}
