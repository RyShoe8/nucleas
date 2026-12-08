import {describe,it,expect} from 'vitest';
import {validateGlb} from '../../../public/three-d/validate.mjs';
function glb(metadata:Record<string,unknown>={asset:{version:'2.0'}}){const text=JSON.stringify(metadata),raw=new TextEncoder().encode(text.padEnd(Math.ceil(text.length/4)*4,' '));const bytes=new ArrayBuffer(20+raw.length),v=new DataView(bytes);v.setUint32(0,0x46546c67,true);v.setUint32(4,2,true);v.setUint32(8,bytes.byteLength,true);v.setUint32(12,raw.length,true);v.setUint32(16,0x4e4f534a,true);new Uint8Array(bytes,20).set(raw);return bytes;}
describe('3D asset validation',()=>{
    it('accepts self-contained glTF 2',()=>expect(validateGlb(glb()).asset.version).toBe('2.0'));
    it.each(['https://private.example/file','file:///etc/passwd','data:application/octet-stream;base64,AAAA'])('blocks model-directed resources: %s',uri=>expect(()=>validateGlb(glb({asset:{version:'2.0'},images:[{uri}]}))).toThrow('Embed'));
    it('rejects truncated files',()=>expect(()=>validateGlb(glb().slice(0,-4))).toThrow('complete'));
    it('rejects out-of-bounds geometry',()=>expect(()=>validateGlb(glb({asset:{version:'2.0'},bufferViews:[{buffer:0,byteLength:100}]}))).toThrow('outside'));
    it('rejects cyclic nodes',()=>expect(()=>validateGlb(glb({asset:{version:'2.0'},nodes:[{children:[1]},{children:[0]}]}))).toThrow('Cyclic'));
});
