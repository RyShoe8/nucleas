import type {MediaEvidence} from './productionContract';

/** Keep full word timing in storage; give decision models bounded, explicitly sampled evidence. */
export function modelEvidence(media:(Omit<MediaEvidence,'frames'>&{frames:{time:number}[];description?:string})[]) {
  const allowance=Math.floor(9500/Math.max(1,media.length));
  return media.map(source=>{
    const blocks:{start:number;end:number;text:string}[]=[];
    for(const word of source.transcript){
      const previous=blocks.at(-1);
      if(previous&&word.end-previous.start<=12&&word.start-previous.end<1&&previous.text.length+word.text.length<280){previous.end=word.end;previous.text+=` ${word.text}`;}
      else blocks.push({...word,text:word.text.slice(0,280)});
    }
    const transcriptBudget=Math.max(0,allowance-450);
    const count=Math.min(blocks.length,Math.floor(transcriptBudget/340));
    const excerpts=Array.from({length:count},(_,index)=>blocks[count===1?0:Math.round(index*(blocks.length-1)/(count-1))]);
    return {
      id:source.id,duration:source.duration,width:source.width,height:source.height,audio:source.audio,audioRole:source.audioRole,
      sampledFrames:source.frames.map(frame=>frame.time),
      description:source.description?.slice(0,Math.min(800,Math.max(80,allowance*.25))),
      warnings:source.warnings.map(warning=>warning.slice(0,100)).slice(0,2),
      speechExcerpts:excerpts,omittedSpeechBlocks:blocks.length-excerpts.length,
    };
  });
}
