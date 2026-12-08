import {expect,it,vi} from 'vitest';
import sharp from 'sharp';
import {submissionAsset} from './submissionAsset';

it('creates a bounded image upload from the approved asset',async()=>{
    const source=await sharp({create:{width:800,height:400,channels:4,background:'#126742'}}).png().toBuffer();
    const send=vi.fn(async()=>new Response(new Uint8Array(source)));
    const file=await submissionAsset('https://assets.example/logo',async()=>true,'image/png',send as typeof fetch);
    expect(file.mimeType).toBe('image/png');expect(file.buffer.length).toBeLessThanOrEqual(100000);
    const metadata=await sharp(file.buffer).metadata();expect(metadata.width).toBe(512);expect(metadata.height).toBe(256);
});
it('checks redirect targets before fetching and rejects documents disguised as images',async()=>{
    const send=vi.fn(async()=>new Response(null,{status:302,headers:{location:'http://127.0.0.1/private'}}));
    await expect(submissionAsset('https://assets.example/logo',async url=>url.startsWith('https://assets.example/'),'image/png',send as typeof fetch)).rejects.toThrow('public asset');
    expect(send).toHaveBeenCalledTimes(1);
    await expect(submissionAsset('https://assets.example/logo',async()=>true,'image/png',(async()=>new Response('<html>Not an image</html>')) as typeof fetch)).rejects.toThrow();
});
