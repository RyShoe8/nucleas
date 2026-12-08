import {it,expect} from 'vitest';
import {editThreeD,inspectThreeD} from './edits';
function fixture(node:Record<string,unknown>={name:'Original'}){
    const raw=Buffer.from(JSON.stringify({asset:{version:'2.0',generator:'Tripo provenance'},nodes:[node]})),json=Buffer.alloc(Math.ceil(raw.length/4)*4,0x20);raw.copy(json);
    const bytes=Buffer.alloc(20+json.length);bytes.writeUInt32LE(0x46546c67);bytes.writeUInt32LE(2,4);bytes.writeUInt32LE(bytes.length,8);bytes.writeUInt32LE(json.length,12);bytes.writeUInt32LE(0x4e4f534a,16);json.copy(bytes,20);return bytes;
}
it('edits observed nodes while retaining provenance and the original input',()=>{
    const bytes=fixture(),out=editThreeD(bytes,[{op:'rename',node:0,name:'Prop'},{op:'transform',node:0,translation:[1,2,3],rotation:[0,0,0,1],scale:[2,2,2]}]);
    expect(inspectThreeD(out)).toMatchObject({nodes:[{name:'Prop',translation:[1,2,3]}],provenance:{generator:'Tripo provenance'}});
    expect(inspectThreeD(bytes).nodes[0].name).toBe('Original');
});
it('rejects invented nodes, scripts, invalid quaternions and singular transforms',()=>{
    for(const edit of [{op:'rename',node:1,name:'missing'},{op:'script',node:0},{op:'transform',node:0,rotation:[0,0,0,0]},{op:'transform',node:0,scale:[0,1,1]}])expect(()=>editThreeD(fixture(),[edit])).toThrow();
    expect(()=>editThreeD(fixture({matrix:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}),[{op:'transform',node:0,translation:[1,2,3]}])).toThrow('Matrix');
});
