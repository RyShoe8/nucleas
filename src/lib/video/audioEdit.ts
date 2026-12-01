import {audioEditSchema,type AudioEdit} from './audioContract';

/** PCM editing shared by waveform preview and the file saved to the timeline. */
export function editAudio(channels:Float32Array[],sampleRate:number,raw:AudioEdit){
  const edit=audioEditSchema.parse(raw);
  if(!channels.length||channels.length>2||sampleRate<16000||sampleRate>96000||channels.some(c=>c.length!==channels[0].length))throw Error('Unsupported audio format.');
  const start=Math.round(edit.start*sampleRate),end=Math.min(channels[0].length,Math.round(edit.end*sampleRate));
  if(end<=start||edit.end>channels[0].length/sampleRate+.05)throw Error('Trim is outside the audio.');
  const frames=end-start,fadeIn=Math.round(edit.fadeIn*sampleRate),fadeOut=Math.round(edit.fadeOut*sampleRate),gain=10**(edit.gainDb/20);
  let peak=0;
  const result=channels.map(channel=>Float32Array.from(channel.subarray(start,end),(sample,i)=>{
    if(!Number.isFinite(sample))throw Error('Audio contains invalid samples.');
    const value=sample*gain*Math.min(1,fadeIn?i/fadeIn:1,fadeOut?(frames-1-i)/fadeOut:1);peak=Math.max(peak,Math.abs(value));return value;
  }));
  if(peak>1)throw Error('This gain would clip. Lower the volume before saving.');
  return result;
}
export function wavBytes(channels:Float32Array[],sampleRate:number){
  const frames=channels[0].length,size=frames*channels.length*2,buffer=new ArrayBuffer(44+size),view=new DataView(buffer);
  const text=(offset:number,value:string)=>{for(let i=0;i<value.length;i++)view.setUint8(offset+i,value.charCodeAt(i));};
  text(0,'RIFF');view.setUint32(4,36+size,true);text(8,'WAVE');text(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channels.length,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*channels.length*2,true);view.setUint16(32,channels.length*2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,size,true);
  for(let i=0;i<frames;i++)for(let c=0;c<channels.length;c++){const v=Math.max(-1,Math.min(1,channels[c][i]));view.setInt16(44+(i*channels.length+c)*2,Math.round(v*(v<0?32768:32767)),true);}
  return buffer;
}
export function waveformPeaks(channel:Float32Array,bars=300){
  const step=Math.max(1,Math.ceil(channel.length/bars));
  return Array.from({length:Math.min(bars,Math.ceil(channel.length/step))},(_,i)=>{let peak=0;for(let j=i*step;j<Math.min((i+1)*step,channel.length);j++)peak=Math.max(peak,Math.abs(channel[j]));return peak;});
}
