import type { TeamRole } from '@/lib/companies/teamRoles';
export type Person={id:string;role:TeamRole;name:string;active:boolean};
export type Assignment={member:Person;task:string;stage:number};
// Keep private assignment text out of desktop URLs and window titles.
export function saveRequest(user:string,text:string){
    const id=crypto.randomUUID(),key='nucleas.assignment.'+user+'.'+id;
    try{
        localStorage.setItem(key,JSON.stringify({text,expires:Date.now()+60000}));
        setTimeout(()=>localStorage.removeItem(key),60000);
        return id;
    }catch{return undefined;}
}
export function takeRequest(user:string,id?:string){
    if(!id)return;
    try{
        const key='nucleas.assignment.'+user+'.'+id;
        const data=JSON.parse(localStorage.getItem(key)||'null');
        if(data?.expires>Date.now())return data.text as string;
    }catch{return undefined;}
}
export const teamRequest=(text:string)=>!/^((please )?ask nucleas|have (?:i|we|you) )/i.test(text)&&/^(?:please )?(?:have|tell|ask|assign) [\s\S]+(?: and (?:have |ask |tell |then )?| then |;|, )[\s\S]+/i.test(text)&&text.length<=3000;
export function delegate(raw:string,team:Person[]):Assignment[]{
    const names=new Map<string,Person[]>();
    for(const p of team.filter(p=>p.active&&p.role!=='tester')){
        for(const n of new Set([p.name,p.name.split(' ')[0],p.role.replaceAll('_',' ')].map(s=>s.trim().toLowerCase()).filter(Boolean))){
            names.set(n,[...(names.get(n)??[]),p]);
        }
    }
    const aliases=[...names.keys()].sort((a,b)=>b.length-a.length);
    const rows:Assignment[]=[];
    let stage=0;
    const parts=raw.trim().replace(/^please /i,'').split(/(\s*[,;]\s*(?:and\s+)?(?:then\s+)?|\s+(?:and then|and|then)\s+)/i);
    for(let i=0;i<parts.length;i+=2){
        const chunk=parts[i].trim().replace(/^(?:ask|have|tell|assign)\s+/i,'');
        const name=aliases.find(n=>chunk.toLowerCase().startsWith(n+' '));
        if(!name){
            if(!rows.length||/^(?:ask|have|tell|assign) /i.test(parts[i])||/then|;/i.test(parts[i-1]))return [];
            rows.at(-1)!.task+=parts[i-1]+parts[i];continue;
        }
        if(names.get(name)!.length!==1)return [];
        if(i&&/then/i.test(parts[i-1]))stage++;
        rows.push({member:names.get(name)![0],task:chunk.slice(name.length).trim().replace(/^to /i,''),stage});
    }
    return rows.length>=2 && rows.length<=6 ? rows:[];
}
