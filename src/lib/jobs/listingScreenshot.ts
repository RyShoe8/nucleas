import 'server-only';
import {createHash} from 'node:crypto';
import Project from '@/lib/models/Project';
import {AiProjectRepository} from '@/lib/models/AiProjectRepository';
import {createInstallationOctokit} from '@/lib/ai/githubAppClient';
import {fetchPublic} from '@/lib/publishing/fetchPublic';

type Entry = {path?:string;type?:string;size?:number;sha?:string};
export function screenshotCandidates(tree:Entry[]) {
    const rank=(path:string)=>/\b(?:overview|dashboard|homepage|main|desktop)\b/i.test(path.replace(/[_/.-]/g,' '))?0:1;
    return tree.filter((file):file is Required<Entry>=>{
        const path=file.path??'';
        if(file.type!=='blob'||!file.sha||!file.size||file.size>3_000_000||! /\.(?:png|jpe?g|webp)$/i.test(path))return false;
        if(/(?:^|\/)(?:games|users|test[s]?|fixtures|node_modules|admin|private|internal|__screenshots__)(?:\/|$)|(?:logo|favicon|avatar|placeholder|thumbnail)/i.test(path))return false;
        return /(?:^|\/)(?:public|static|press-kit|presskit|screenshots?)\//i.test(path) && /screenshots?[/_.-]|[-_.]screenshots?\.|(?:brand|press-kit|presskit)\/(?:[\w-]+-view|dashboard|overview|desktop|launcher)\./i.test(path);
    }).sort((a,b)=>rank(a.path)-rank(b.path)||a.path.localeCompare(b.path));
}

// The browser receives only an anonymously readable image. Verify it is the exact blob
// in this company's bound repository before adding it to an external submission.
export async function findListingScreenshot(organizationId:string,companyId:string,target:string){
    const projects=await Project.find({clientId:companyId}).distinct('_id');
    const repos=await AiProjectRepository.find({organizationId,projectId:{$in:projects},installationId:{$nin:[null,'']}}).select('owner repo installationId defaultBranch').lean();
    for(const repo of repos){
        if(!repo.installationId)continue;
        try{
            const client=createInstallationOctokit(repo.installationId);
            const {data}=await client.rest.git.getTree({owner:repo.owner,repo:repo.repo,tree_sha:repo.defaultBranch||'main',recursive:'1',request:{timeout:5000}});
            for(const file of screenshotCandidates(data.tree).slice(0,3)){
                const path=file.path.split('/').map(encodeURIComponent).join('/');
                const relative=path.match(/(?:^|\/)(?:public|static)\/(.+)$/)?.[1];
                const urls=[...(relative?[new URL('/'+relative,new URL(target).origin).href]:[]),`https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/${(repo.defaultBranch||'main').split('/').map(encodeURIComponent).join('/')}/${path}`];
                for(const url of urls){
                    try{
                        const image=await fetchPublic(url,{maxBytes:file.size,timeoutMs:3500,fetcher:fetch});
                        if(!/^image\/(png|jpeg|webp)$/i.test(image.contentType)||image.bytes.length!==file.size)continue;
                        if(createHash('sha1').update('blob '+file.size+'\0').update(image.bytes).digest('hex')===file.sha)return url;
                    }catch{ /* An unpublished or transformed copy is unsuitable. */ }
                }
            }
        }catch{ /* An unavailable repo must not interrupt the listing. */ }
    }
    return null;
}
