import {afterEach,it,expect,vi} from 'vitest';
import {createHash} from 'node:crypto';
vi.mock('@/lib/storage/roglyCreative',()=>({CREATIVE_PREFIX:'nucleas/creative/',openCreativeStorage:vi.fn(),creativeUrl:vi.fn()}));
import {verifyVideoObject,videoKeys} from './storage';
afterEach(()=>vi.unstubAllGlobals());
const digest=(raw:string)=>createHash('sha256').update(raw).digest('hex');
function serve(raw:string,etag=true){vi.stubGlobal('fetch',vi.fn(async()=>new Response(raw,{headers:etag?{etag:'"verified"'}:{}})));}
it('verifies streamed bytes and extracts actual EffectCraft object-map references',async()=>{
 const id='b'.repeat(24),raw=JSON.stringify({schema:2,items:{1:{path:`/${id}.png`}}});serve(raw);
 expect(await verifyVideoObject('https://s3.rogly.net/test',Buffer.byteLength(raw),digest(raw),'ecproj')).toEqual({etag:'"verified"',mediaIds:[id]});
});
it('rejects changed, oversized, incomplete or unreceipted storage objects',async()=>{
 serve('changed');await expect(verifyVideoObject('https://s3.rogly.net/test',7,digest('correct'),'mp4')).rejects.toThrow(/match/);
 serve('too large');await expect(verifyVideoObject('https://s3.rogly.net/test',1,digest('x'),'mp4')).rejects.toThrow(/larger/);
 serve('x',false);await expect(verifyVideoObject('https://s3.rogly.net/test',1,digest('x'),'mp4')).rejects.toThrow(/receipt/);
});
it('cannot construct a game or arbitrary deletion path',()=>{
 expect(videoKeys('a'.repeat(24),'b'.repeat(24),'c'.repeat(24),'mp4').source).toBe(`nucleas/creative/organizations/${'a'.repeat(24)}/companies/${'b'.repeat(24)}/videos/${'c'.repeat(24)}/source.mp4`);
 expect(()=>videoKeys('../games','b'.repeat(24),'c'.repeat(24),'mp4')).toThrow();
 expect(()=>videoKeys('a'.repeat(24),'b'.repeat(24),'c'.repeat(24),'../../game')).toThrow();
});
