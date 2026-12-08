export const MAX_MODEL_BYTES = 64 * 1024 * 1024;
/** Accept self-contained glTF 2 binaries only. No model-directed network access. */
export function validateGlb(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 20 || buffer.byteLength > MAX_MODEL_BYTES) throw Error('Use a GLB file between 20 bytes and 64 MB.');
  const view = new DataView(buffer);
  if (view.getUint32(0,true)!==0x46546c67 || view.getUint32(4,true)!==2 || view.getUint32(8,true)!==buffer.byteLength) throw Error('This is not a complete glTF 2 GLB file.');
  const length=view.getUint32(12,true);
  if(view.getUint32(16,true)!==0x4e4f534a || length>4*1024*1024 || length%4 || length+20>buffer.byteLength) throw Error('Invalid or oversized GLB metadata.');
  const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
  if(json.asset?.version!=='2.0') throw Error('Only glTF 2 models are supported.');
  let offset=20+length, binaryLength=0;
  while(offset<buffer.byteLength){
    if(offset+8>buffer.byteLength)throw Error('Truncated GLB chunk.');
    const size=view.getUint32(offset,true),type=view.getUint32(offset+4,true);
    if(size%4||offset+8+size>buffer.byteLength)throw Error('Invalid GLB chunk length.');
    if(type===0x004e4942){if(binaryLength)throw Error('Multiple binary chunks are not supported.');binaryLength=size;}
    offset+=8+size;
  }
  if((json.buffers?.length||0)>1 || (json.buffers||[]).some(b=>!Number.isSafeInteger(b.byteLength)||b.byteLength<0||b.byteLength>binaryLength))throw Error('Invalid embedded buffer.');
  for(const item of [...(json.buffers||[]),...(json.images||[])]) if(item.uri) throw Error('Embed all textures and buffers in the GLB before importing. External and data URLs are not allowed.');
  if((json.nodes?.length||0)>10000 || (json.animations?.length||0)>100 || (json.materials?.length||0)>1000) throw Error('This model is too complex for interactive editing.');
  let expanded=0;
  for(const b of json.bufferViews||[]) {
    const start=b.byteOffset??0;
    if(b.buffer!==0 || !Number.isSafeInteger(start)||start<0 || !Number.isSafeInteger(b.byteLength)||b.byteLength<0 || start+b.byteLength>binaryLength)throw Error('Buffer view is outside the model.');
    const compression=b.extensions?.EXT_meshopt_compression;
    const bytes=compression ? compression.count*compression.byteStride : b.byteLength;
    if(!Number.isSafeInteger(bytes) || bytes<0) throw Error('Invalid buffer size.');
    expanded+=bytes;
  }
  if(expanded>256*1024*1024 || (json.accessors||[]).some(a=>!Number.isSafeInteger(a.count)||a.count<0||a.count>5_000_000)) throw Error('The expanded model exceeds the editor memory limit.');
  const nodes=json.nodes||[],seen=new Set(),active=new Set();
  function visit(i,depth=0){if(!Number.isInteger(i)||i<0||i>=nodes.length||depth>128)throw Error('Invalid or overly deep scene hierarchy.');if(active.has(i))throw Error('Cyclic scene hierarchy.');if(seen.has(i))return;active.add(i);for(const child of nodes[i].children||[])visit(child,depth+1);active.delete(i);seen.add(i);}
  for(let i=0;i<nodes.length;i++)visit(i);
  return json;
}
