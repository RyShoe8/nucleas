/** Only native decoder metadata can establish that an imported movie has no audio track. */
export function movieHasNoAudio(snapshot:unknown,id:string):boolean {
  if(!snapshot||typeof snapshot!=='object'||!('project' in snapshot))return false;
  const project=(snapshot as {project?:{items?:Record<string,{name?:string;kind?:{Media?:{info?:{kind?:string;audio_streams?:unknown[]}}}}>}}).project;
  const item=Object.values(project?.items??{}).find(item=>item.name?.startsWith(`${id}.`));
  const info=item?.kind?.Media?.info;
  return info?.kind==='Movie'&&Array.isArray(info.audio_streams)&&info.audio_streams.length===0;
}
