import {describe,it,expect} from 'vitest';
import {audioRequestSchema} from './audioContract';
import {editAudio,wavBytes,waveformPeaks} from './audioEdit';
describe('audio generation and editing',()=>{
  it('bounds expensive generations and requires exact narration text',()=>{
    expect(()=>audioRequestSchema.parse({kind:'narration',brief:'Welcome'})).toThrow(/script/);
    expect(()=>audioRequestSchema.parse({kind:'music',brief:'Soft instrumental',duration:9})).toThrow();
    expect(()=>audioRequestSchema.parse({kind:'sound_effect',brief:'Door opens',duration:31})).toThrow();
    expect(()=>audioRequestSchema.parse({kind:'music',brief:'Soft instrumental',variants:3})).toThrow();
    expect(audioRequestSchema.parse({kind:'music',brief:'Soft instrumental'}).variants).toBe(1);
  });
  it('writes the same trimmed, faded stereo signal used by playback',()=>{
    const channels=[new Float32Array(32000).fill(.5),new Float32Array(32000).fill(-.25)];
    const edited=editAudio(channels,16000,{start:.5,end:1.5,gainDb:-6.0206,fadeIn:.1,fadeOut:.1});
    expect(edited[0]).toHaveLength(16000);expect(edited[0][0]).toBe(0);expect(edited[0].at(-1)).toBe(0);expect(edited[0][8000]).toBeCloseTo(.25);expect(edited[1][8000]).toBeCloseTo(-.125);
    const wav=new DataView(wavBytes(edited,16000));expect(wav.getUint32(4,true)).toBe(64036);expect(wav.getUint16(22,true)).toBe(2);expect(wav.getUint32(24,true)).toBe(16000);expect(wav.getInt16(44+8000*4,true)).toBe(8192);
    expect(waveformPeaks(edited[0],100)).toHaveLength(100);
  });
  it('rejects clipping, invalid samples, and trims beyond the take',()=>{
    const edit={start:0,end:1,gainDb:12,fadeIn:0,fadeOut:0};
    expect(()=>editAudio([new Float32Array(16000).fill(.9)],16000,edit)).toThrow(/clip/);
    expect(()=>editAudio([new Float32Array(16000).fill(NaN)],16000,edit)).toThrow(/invalid/);
    expect(()=>editAudio([new Float32Array(16000)],16000,{...edit,end:2})).toThrow(/outside/);
    expect(()=>editAudio([new Float32Array(16000)],16000,{...edit,fadeIn:1,fadeOut:1})).toThrow(/fit/);
  });
});
