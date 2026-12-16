// Two soft notes. Release the audio device after each alert, including blocked autoplay.
export function playChime() {
  const audio = new AudioContext();
  const start = audio.currentTime;
  try {
    for (const [offset, hz, volume] of [[0,659.25,.09],[.105,987.77,.065]]) {
      const note = audio.createOscillator(), gain = audio.createGain();
      const at = start + offset;
      note.frequency.value = hz;
      gain.gain.setValueAtTime(0,at);
      gain.gain.linearRampToValueAtTime(volume,at+.016);
      gain.gain.exponentialRampToValueAtTime(.0001,at+.48);
      note.connect(gain).connect(audio.destination);
      note.start(at);
      note.stop(at+.5);
    }
    void audio.resume().catch(()=>{});
  } finally {
    setTimeout(()=>void audio.close().catch(()=>{}),900);
  }
}
