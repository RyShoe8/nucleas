/** Download only a prepared public asset; redirects are checked before fetching them.
 * Re-encode images so active SVG/HTML and metadata never reach the destination. */
export async function submissionAsset(raw:string, safe:(url:string)=>Promise<boolean>, accept='', fetcher:typeof fetch=fetch,wide=false, maxSide=wide?1600:512) {
    const {default:sharp}=await import('sharp');
    let url=raw;
    for(let hop=0;hop<4;hop++){
        if(!await safe(url))throw Error('The prepared upload is not a verified public asset.');
        const response=await fetcher(url,{redirect:'manual',signal:AbortSignal.timeout(15000)});
        if(response.status>=300&&response.status<400){
            const next=response.headers.get('location');await response.body?.cancel();
            if(!next)throw Error('The upload asset redirected without a destination.');
            url=new URL(next,url).href;continue;
        }
        if(!response.ok){await response.body?.cancel();throw Error('The prepared upload could not be downloaded.');}
        const reader=response.body?.getReader();if(!reader)throw Error('The prepared upload is empty.');
        const chunks:Uint8Array[]=[];let size=0;
        try {while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>3_000_000)throw Error('The prepared upload exceeds 3 MB.');chunks.push(part.value);}}
        finally{await reader.cancel().catch(()=>undefined);}
        const png=!accept||/image\/\*|image\/png|\.png/i.test(accept);
        const jpeg=/image\/jpeg|\.jpe?g/i.test(accept);
        if(!png&&!jpeg)throw Error('This upload requires a different file type; a person must supply it.');
        const source=Buffer.concat(chunks);
        for(const side of new Set((wide?[1600,1280,960,640,512,256]:[512,256,128]).map(size=>Math.min(size,maxSide)))){
            let image=sharp(source,{limitInputPixels:16_000_000}).rotate().resize(side,side,{fit:'inside',withoutEnlargement:true});
            image=png?image.png({palette:true,compressionLevel:9}):image.flatten({background:'#ffffff'}).jpeg({quality:85});
            const buffer=await image.toBuffer();
            if(buffer.length<=100_000)return {name:(wide?'platform-screenshot':'company-logo')+(png?'.png':'.jpg'),mimeType:png?'image/png':'image/jpeg',buffer};
        }
        throw Error('The prepared image cannot fit the upload limit.');
    }
    throw Error('The prepared asset redirected too many times.');
}
