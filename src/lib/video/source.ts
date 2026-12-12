import {isBundledBumper} from './bumperAssets';
/** Validate portable project metadata before it can pin storage references. */
export function videoSourceReferences(raw:string,extension:string):string[]{
  const value=JSON.parse(raw);
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid editor project.');
  if(extension==='fcproj'&&(!value.project?.items||!value.schema_version))throw Error('Not a FilmCraft project.');
  if(extension==='ecproj'&&(!value.items||typeof value.items!=='object'||!value.schema))throw Error('Not an EffectCraft project.');
  const media=/\.(?:mp4|webm|mov|wav|mp3|ogg|m4a|png|jpg|jpeg|webp|gif|srt|vtt)$/i;
  const immutable=/^(?:\/files\/|\/)?([a-f0-9]{24})\.(?:mp4|webm|mov|wav|mp3|ogg|m4a|png|jpg|jpeg|webp|gif|srt|vtt)$/i;
  const visit=(node:unknown,depth=0)=>{
    if(depth>80)throw Error('Project metadata is too deeply nested.');
    if(!node||typeof node!=='object')return;
    for(const[key,item]of Object.entries(node)){
      if(typeof item==='string'&&/^(path|file|filename|uri|url|src)$/i.test(key)&&media.test(item)&&!immutable.test(item)&&!isBundledBumper(item)){
        throw Error('This edit uses media imported outside Video Studio. Import those files with Nucleas’s Import media button and relink them before saving. Your open edit is unchanged.');
      }
      if(item&&typeof item==='object')visit(item,depth+1);
    }
  };visit(value);
  return [...new Set([...raw.matchAll(/\b([a-f0-9]{24})\.(?:mp4|webm|mov|wav|mp3|ogg|m4a|png|jpg|jpeg|webp|gif|srt|vtt)\b/gi)].map(m=>m[1].toLowerCase()))];
}
/** Leave footage/clip IDs, timing, transforms and written copy; omit verbose renderer defaults. */
export function compactVideoSource(value:unknown):unknown{
  return JSON.parse(JSON.stringify(value,(key,item)=>{
    if(['view','generator','identity','metadata','created'].includes(key))return undefined;
    if(key==='effects'&&Array.isArray(item))return item.map(effect=>({effect:effect.effect,enabled:effect.enabled,...(effect.effect==='graphic_text'?{text:effect.params?.text,font:effect.params?.font,size:effect.params?.size}:{} )}));
    return item;
  }));
}
