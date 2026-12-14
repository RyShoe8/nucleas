'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Room } from 'livekit-client';
import { getSpeechRecognitionConstructor, type SpeechRecognitionInstance } from '@/lib/voice/speechRecognitionTypes';

export type VoiceState = 'off' | 'joining' | 'on';

/**
 * Talking in a live room: what this person says is transcribed in their browser and posted to the room as a
 * spoken line, so the teammate and the outcome see it. If a call service (LiveKit) is set up, people also hear
 * each other live; without it, talking still works.
 * The teammate's replies are read aloud here while voice is on. Recognition pauses while they speak.
 */
export function useRoomVoice(roomId: string, onSpoken: (text: string) => void) {
  const [state, setState] = useState<VoiceState>('off'), [muted, setMuted] = useState(false);
  const [notice, setNotice] = useState(''), [people, setPeople] = useState<string[]>([]), [speaking, setSpeaking] = useState<string[]>([]);
  const room = useRef<Room | null>(null), recognition = useRef<SpeechRecognitionInstance | null>(null), audio = useRef<HTMLElement[]>([]);
  const listening = useRef(false), spoken = useRef(onSpoken);
  useEffect(() => { spoken.current = onSpoken; }, [onSpoken]);

  const listen = useCallback((on: boolean) => {
    listening.current = on;
    const r = recognition.current;
    if (!r) return;
    try { if (on) r.start(); else r.stop(); } catch { /* already in that state */ }
  }, []);

  const leave = useCallback(() => {
    listen(false); recognition.current = null;
    room.current?.disconnect().catch(() => undefined); room.current = null;
    audio.current.forEach(el => el.remove()); audio.current = [];
    if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
    setState('off'); setMuted(false); setPeople([]); setSpeaking([]);
  }, [listen]);

  const join = useCallback(async () => {
    if (state !== 'off') return;
    setState('joining'); setNotice('');
    try {
      const res = await fetch(`/api/os/comms/team/${roomId}/voice`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      // Without a call service (LiveKit) set up, talking still works: what you say is written into the room
      // and the teammate answers aloud. Only hearing other people live needs the call service.
      const call = res.ok;
      if (!res.ok && res.status !== 503) throw Error(body.error || 'Could not start talking.');
      if (call) {
        const { Room, RoomEvent, Track } = await import('livekit-client');
        const r = new Room({ adaptiveStream: true, dynacast: true });
        const refresh = () => setPeople([...r.remoteParticipants.values()].map(p => p.name || p.identity));
        r.on(RoomEvent.TrackSubscribed, track => {
          if (track.kind !== Track.Kind.Audio) return;
          const el = track.attach(); el.style.display = 'none'; document.body.appendChild(el); audio.current.push(el);
        });
        r.on(RoomEvent.TrackUnsubscribed, track => { track.detach().forEach(el => el.remove()); });
        r.on(RoomEvent.ParticipantConnected, refresh).on(RoomEvent.ParticipantDisconnected, refresh);
        r.on(RoomEvent.ActiveSpeakersChanged, list => setSpeaking(list.map(p => p.name || p.identity)));
        r.on(RoomEvent.Disconnected, () => { if (room.current === r) leave(); });
        await r.connect(body.url, body.token);
        await r.localParticipant.setMicrophoneEnabled(true);
        room.current = r; refresh();
      }
      const Recognition = getSpeechRecognitionConstructor();
      if (Recognition) {
        const rec = new Recognition();
        rec.continuous = true; rec.interimResults = false; rec.lang = navigator.language || 'en-US';
        rec.onresult = e => {
          for (let i = e.resultIndex; i < e.results.length; i++) {
            const text = e.results[i].isFinal ? e.results[i][0]?.transcript.trim() : '';
            if (text) spoken.current(text);
          }
        };
        // Browsers stop recognition after a pause; keep it going while voice is on.
        rec.onend = () => { if (listening.current) { try { rec.start(); } catch { /* restarting */ } } };
        rec.onerror = () => undefined;
        recognition.current = rec; listen(true);
      } else if (call) setNotice('This browser cannot transcribe speech, so what you say is heard but not written into the room. Type anything the teammate should see.');
      else throw Error('This browser cannot turn speech into text. Try Chrome or Edge, or type instead.');
      setState('on');
    } catch (e) {
      setNotice(e instanceof Error && e.message ? e.message : 'Could not start talking.');
      room.current?.disconnect().catch(() => undefined); room.current = null; setState('off');
    }
  }, [leave, listen, roomId, state]);

  const toggleMute = useCallback(() => {
    const next = !muted;
    room.current?.localParticipant.setMicrophoneEnabled(!next).catch(() => undefined);
    listen(!next); setMuted(next);
  }, [listen, muted]);

  /** Reads a teammate's reply aloud while voice is on, without transcribing it back into the room. */
  const say = useCallback((text: string) => {
    if (state !== 'on' || typeof speechSynthesis === 'undefined') return;
    const line = new SpeechSynthesisUtterance(text.replace(/[#*_`>]/g, '').slice(0, 1200));
    const resume = () => { if (!muted) listen(true); };
    line.onend = resume; line.onerror = resume;
    listen(false); speechSynthesis.speak(line);
  }, [listen, muted, state]);

  useEffect(() => () => leave(), [leave]);
  return { state, muted, notice, people, speaking, join, leave, toggleMute, say };
}
