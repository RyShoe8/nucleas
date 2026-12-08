import {z} from 'zod';
import {validateGlb,MAX_MODEL_BYTES} from '../../../public/three-d/validate.mjs';

const vector=z.tuple([z.number().finite().min(-100000).max(100000),z.number().finite().min(-100000).max(100000),z.number().finite().min(-100000).max(100000)]);
const edit=z.discriminatedUnion('op',[
    z.object({op:z.literal('rename'),node:z.number().int().min(0),name:z.string().trim().min(1).max(180)}).strict(),
    z.object({op:z.literal('transform'),node:z.number().int().min(0),translation:vector.optional(),scale:vector.optional(),rotation:z.tuple([z.number().finite(),z.number().finite(),z.number().finite(),z.number().finite()]).optional()}).strict(),
]);
function arrayBuffer(bytes:Buffer){return bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength) as ArrayBuffer;}
export function inspectThreeD(bytes:Buffer){
    const model=validateGlb(arrayBuffer(bytes));
    return {nodes:(model.nodes??[]).slice(0,200).map((n:Record<string,unknown>,index:number)=>({index,name:n.name??'',mesh:n.mesh,skin:n.skin,translation:n.translation,rotation:n.rotation,scale:n.scale,matrix:n.matrix})),totalNodes:model.nodes?.length??0,animations:(model.animations??[]).map((a:{name?:string})=>a.name??''),provenance:model.asset};
}
/** Only edits observed node metadata/TRS. Embedded geometry, animations and provenance remain intact. */
export function editThreeD(bytes:Buffer,operations:unknown){
    const edits=z.array(edit).min(1).max(32).parse(operations),model=validateGlb(arrayBuffer(bytes));
    for(const op of edits){
        const node=model.nodes?.[op.node];if(!node)throw Error(`Node ${op.node} does not exist. Inspect the model first.`);
        if(op.op==='rename'){node.name=op.name;continue;}
        if(node.matrix)throw Error('Matrix-based nodes must be transformed in 3D Studio.');
        if(!op.translation&&!op.rotation&&!op.scale)throw Error('Supply a transform.');
        if(op.rotation&&Math.abs(Math.hypot(...op.rotation)-1)>0.001)throw Error('Rotation must be a normalized quaternion.');
        if(op.scale?.some(v=>Math.abs(v)<0.0001))throw Error('Scale cannot collapse a model axis.');
        if(op.translation)node.translation=op.translation;
        if(op.rotation)node.rotation=op.rotation;
        if(op.scale)node.scale=op.scale;
    }
    const text=JSON.stringify(model),json=Buffer.from(text),padded=Buffer.alloc(Math.ceil(json.length/4)*4,0x20);json.copy(padded);
    const tail=bytes.subarray(20+bytes.readUInt32LE(12)),result=Buffer.alloc(20+padded.length+tail.length);
    if(result.length>MAX_MODEL_BYTES)throw Error('Edited model exceeds the storage limit.');
    bytes.copy(result,0,0,20);result.writeUInt32LE(result.length,8);result.writeUInt32LE(padded.length,12);padded.copy(result,20);tail.copy(result,20+padded.length);
    validateGlb(arrayBuffer(result));return result;
}
