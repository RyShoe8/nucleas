export const VIDEO_RETENTION={unapprovedRenderDays:14,supersededSourceDays:30,unusedMediaDays:30,minimumVersions:3} as const;
export type RetentionFile={id:string;kind:string;createdAt:Date;state:string;approvedAt?:Date|null;expiresAt?:Date|null;sourceId?:string;mediaIds:string[]};
/** Keep reference closure, not just the newest dates. An approved preview must remain editable. */
export function disposableVideoFiles(files:RetentionFile[],current:{sourceId?:string;mediaIds:string[]},now=new Date()){
  const keep=new Set<string>(current.mediaIds);if(current.sourceId)keep.add(current.sourceId);
  const byId=new Map(files.map(f=>[f.id,f]));
  const age=(f:RetentionFile)=>(now.getTime()-f.createdAt.getTime())/86400000;
  const sources=files.filter(f=>f.kind==='source'&&f.state==='complete').sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime());
  for(const f of sources.slice(0,VIDEO_RETENTION.minimumVersions))keep.add(f.id);
  // A pending human review must not disappear just because nobody opened it for two weeks.
  for(const f of files.filter(f=>f.kind==='render'&&f.state==='complete').sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime()).slice(0,2))keep.add(f.id);
  for(const f of files){
    const unfinished=['pending','verifying'].includes(f.state);
    if(f.approvedAt||(unfinished&&(!f.expiresAt||f.expiresAt>now)))keep.add(f.id);
    const days=f.kind==='source'?VIDEO_RETENTION.supersededSourceDays:f.kind==='render'?VIDEO_RETENTION.unapprovedRenderDays:VIDEO_RETENTION.unusedMediaDays;
    if(age(f)<(unfinished?1:days))keep.add(f.id);
  }
  const visit=(id:string)=>{const f=byId.get(id);if(!f)return;for(const ref of [...f.mediaIds,...(f.sourceId?[f.sourceId]:[])])if(!keep.has(ref)){keep.add(ref);visit(ref);}};
  for(const id of [...keep])visit(id);
  return files.filter(f=>f.state!=='deleted'&&!keep.has(f.id)&&!f.approvedAt).map(f=>f.id);
}
