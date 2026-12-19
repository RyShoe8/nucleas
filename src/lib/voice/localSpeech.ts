export type SpeechMode = 'local'|'cloud'|'fallback';
export function speechMode():SpeechMode {
    try {
        const mode=localStorage.getItem('nucleas.speech');
        if(mode==='cloud'||mode==='fallback')return mode;
    } catch { /* Local only when preferences are unavailable. */ }
    return 'local';
}

export async function localSpeech(blob:Blob) {
    const bridge=window.nucleasDesktop?.localSpeech;
    if(!bridge)throw Error('Update Nucleas Desktop to use offline voice.');
    const context=new OfflineAudioContext(1,1,16000);
    const decoded=await context.decodeAudioData(await blob.arrayBuffer());
    const samples=decoded.getChannelData(0);
    const pcm=new Int16Array(samples.length);
    for(let i=0;i<pcm.length;i++)pcm[i]=Math.round(Math.min(1,Math.max(-1,samples[i]))*32767);
    return bridge(new Uint8Array(pcm.buffer));
}
