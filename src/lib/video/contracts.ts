import { z } from 'zod';
export const VIDEO_ENGINES = { filmcraft: '0.21.0', effectcraft: '0.26.0' } as const;
export type VideoEditor = keyof typeof VIDEO_ENGINES;
export const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
export const VIDEO_EXTENSIONS = ['fcproj','ecproj','mp4','webm','mov','wav','mp3','ogg','m4a','png','jpg','jpeg','webp','gif','srt','vtt'] as const;
export const objectId = z.string().regex(/^[a-f0-9]{24}$/i);
export const editorSchema = z.enum(['filmcraft','effectcraft']);
export const titleSchema = z.string().trim().min(1).max(160);
export const reviewSchema = z.object({ visual:z.literal(true), audio:z.literal(true), captions:z.literal(true), rights:z.literal(true), brand:z.literal(true) }).strict();
export function videoExtension(name:string) {
  const ext = name.split('.').pop()?.toLowerCase();
  if (!VIDEO_EXTENSIONS.includes(ext as typeof VIDEO_EXTENSIONS[number])) throw Error('Choose a supported video, audio, image, caption or editor project file.');
  return ext as typeof VIDEO_EXTENSIONS[number];
}
// Only local editing commands. File access, expressions/scripts, network and publication are absent.
export const VIDEO_COMMANDS: Record<VideoEditor, Record<string,string>> = {
  filmcraft: {
    'file.newSequence':'name,width,height,fps (use 1920×1080 or 1080×1920; 24/30/60 fps)',
    'timeline.place':'item (observed ID), track (V1/A1 etc), seconds, sourceIn:{seconds}, duration:{seconds}',
    'timeline.move':'moves:[{clip:observedId,track:V1,time:{seconds:0}}], insert:false',
    'timeline.trim':'clip (observed ID), edge:in|out, mode:regular|ripple, deltaFrames:number',
    'sequence.settings':'width,height,fps,name',
    'sequence.applyVideoTransition':'clip (observed ID), effect, frames, edge, align',
    'sequence.applyAudioTransition':'clip (observed ID), effect, frames, edge, align',
    'graphics.newText':'text,position:[x,y],box:[width,height],size,font,seconds,track:index',
    'graphics.setText':'clip:observedId,layer:index,text',
    'captions.add':'text,seconds,durationSeconds,track:C1',
  },
  effectcraft: {
    'comp.new':'name,width,height,frameRate,duration,background',
    'layer.newText':'text,name,position:[x,y],size,fill,font',
    'layer.newSolid':'name,color:#hex,width,height',
    'layer.setText':'layer:observedId,text,size,fill,font',
    'comp.settings':'comp:observedId,width,height,frameRate,duration,background',
    'layer.setTransform':'layers:[observedId],prop:anchor|position|scale|rotation|opacity,value',
    'prop.addKey':'layer:observedId (omit for newly selected layer),path:transform/position|transform/scale|transform/rotation|transform/opacity,time:seconds,value,timeBase:layer|comp',
    'keys.set':'layer:observedId (omit for newly selected layer),path:transform/position|transform/scale|transform/rotation|transform/opacity,time:seconds,value,timeBase:layer|comp',
    'keys.setEase':'layer:observedId,path:transform/position|transform/scale|transform/rotation|transform/opacity,time:seconds,side:in|out,influence:0..100',
  },
};
const editSchema=z.object({command:z.string().max(80),params:z.record(z.unknown()),reason:z.string().trim().min(1).max(300)}).strict();
export function validateVideoEdits(editor:VideoEditor, value:unknown) {
  const operations=z.array(editSchema).min(1).max(32).parse(value);
  if(JSON.stringify(operations).length>20000)throw Error('Keep this edit focused on at most 20 KB of instructions.');
  for(const op of operations){
    if(!Object.hasOwn(VIDEO_COMMANDS[editor],op.command))throw Error(`Unsupported editing command: ${op.command}`);
    const inspect=(v:unknown,depth=0):void=>{
      if(depth>5)throw Error('Edit parameters are too deeply nested.');
      if(typeof v==='number'&&(!Number.isFinite(v)||Math.abs(v)>1e6))throw Error('Edit number is out of range.');
      if(typeof v==='string'&&(v.length>2048||/https?:|file:|javascript:|<script|[A-Z]:\\/i.test(v)))throw Error('Commands cannot fetch URLs, run scripts or access local files.');
      if(v&&typeof v==='object')for(const[k,item]of Object.entries(v)){
        const propertyPath=depth===0&&editor==='effectcraft'&&(op.command.startsWith('keys.')||op.command==='prop.addKey')&&k==='path'&&typeof item==='string'&&/^transform\/(position|scale|rotation|opacity)$/.test(item);
        if(/path|url|script|expression|__proto__|prototype|constructor/i.test(k)&&!propertyPath)throw Error('Unsafe edit parameter.');inspect(item,depth+1);
      }
    };inspect(op.params);
    for(const key of ['width','height'])if(op.params[key]!==undefined&&(!Number.isInteger(op.params[key])||Number(op.params[key])<64||Number(op.params[key])>3840))throw Error('Video dimensions must be between 64 and 3840 pixels.');
    for(const key of ['fps','frameRate'])if(op.params[key]!==undefined&&(typeof op.params[key]!=='number'||Number(op.params[key])<1||Number(op.params[key])>60))throw Error('Frame rate must be between 1 and 60.');
    for(const key of ['durationSeconds','seconds'])if(typeof op.params[key]==='number'&&(op.params[key]<0||op.params[key]>1200))throw Error('Keep video edits within 20 minutes.');
    if(['comp.new','comp.settings'].includes(op.command)&&typeof op.params.duration==='number'&&(op.params.duration<=0||op.params.duration>120))throw Error('Motion compositions support up to two minutes.');
  }
  return operations;
}
