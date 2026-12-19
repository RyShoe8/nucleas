import type {Seat} from './meeting';
import {teamRoleFor} from '../companies/teamRoles';

export function mentions(text: string, name: string): boolean {
  const first = name.trim().split(/\s+/)[0];
  if (!first) return false;
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])@?${escape(first)}([^\\p{L}]|$)`, 'iu').test(text);
}

export function chooseSpeakers(text:string,seats:Seat[],raw:string,spoken:boolean){
    const none={roles:[] as Seat[],draft:false,proactive:false};
    if(!seats.length||/^(?:thanks?(?: you)?|ok(?:ay)?|yes|no|hi|hello|got it|sounds good|uh+|um+)[.! ]*$/i.test(text.trim()))return none;
    const names=seats.filter(p=>{
        const first=p.name.trim().split(/\s+/)[0];
        const name=seats.filter(s=>s.name.split(/\s+/)[0].toLowerCase()===first.toLowerCase()).length===1?first:p.name;
        if(name===first)return mentions(text,p.name);
        return name&&new RegExp('(?:^|\\s)@?'+name.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'(?=$|[\\s,.?!:])','i').test(text);
    });
    const draft=/\b(?:draft|create|write|update|revise|make|build|prepare|put together)\b.{0,60}\bplan\b/i.test(text);
    let result:{speakers?:unknown;intent?:unknown;value?:unknown}|undefined;
    try{result=JSON.parse(raw)}catch{/* Use a narrow fallback for an explicit question. */}
    const requested=Array.isArray(result?.speakers)?result.speakers:[];
    const matches=[...new Set(requested)].flatMap(i=>typeof i==='number'&&Number.isInteger(i)&&seats[i]?[seats[i]]:[]);
    const explicit=draft||/\?|\b(?:what|how|why|when|where|which|should|could|can you|please|thoughts|ideas|explain|suggest|recommend|help me)\b/i.test(text);
    if(result?.intent==='silent'&&!draft&&!(names.length&&explicit))return none;
    const proactive=result?.intent==='insight'||(!explicit&&!names.length&&result?.intent!=='answer'&&result?.intent!=='plan');
    if(proactive&&(!spoken||result?.intent!=='insight'||result.value!=='high'||!matches.length))return none;
    const fallback=seats.find(p=>p.role===teamRoleFor({request:text}))??seats[0];
    const roles=names.length?names:matches.length?matches:[fallback];
    return {roles:roles.slice(0,proactive?1:3),draft:draft||result?.intent==='plan',proactive};
}
