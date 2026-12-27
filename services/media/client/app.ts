import { voiceControls } from './controls';
import { RoomEvent, Track, type RemoteParticipant, type RemoteTrackPublication } from 'livekit-client';
import { mediaRoom, publishScreen, stopScreen } from '../../../src/lib/comms/mediaRoom';

const ticket = location.hash.slice(1);
history.replaceState(null, '', location.pathname);
const el = (id: string) => document.getElementById(id)!;
const button = (id: string) => el(id) as HTMLButtonElement;
const toggle = (id: string, on: boolean, label: string) => {
  button(id).setAttribute('aria-pressed', String(on));
  button(id).textContent = label;
};
function show(error: unknown) {
  el('error').textContent = error instanceof Error ? error.message : 'Please try again.';
}

async function post(action: string, key: string, body: object = {}) {
  const r = await fetch('./v1/' + action, {
    method: 'POST',
    redirect: 'error',
    keepalive: action === 'leave',
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(9000),
  });
  const data = await r.json();
  if (!r.ok) throw Error(data.error || 'Call unavailable.');
  return data;
}

async function start() {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(ticket)) throw Error('Open a new call from your app.');
  const { token, url, session, camera, tier, project } = await post('join', ticket);
  const premium = tier === 'premium';
  const room = mediaRoom(premium, true);
  const me = room.localParticipant;
  const quality = el('quality') as HTMLSelectElement;
  const ptt = el('ptt') as HTMLInputElement;
  const device = el('device') as HTMLSelectElement;
  const watching = new Set<string>();
  const levels = new Map<string, number>();
  const tracks = new Map<Track, HTMLElement>();
  let ended = false,
    deaf = false,
    muted = true,
    held = false,
    locked = false,
    online = false,
    changing = false,
    sharing = false,
    shareBusy = false;

  function end(message: string) {
    if (ended) return;
    ended = true;
    controls.stop();
    void post('leave', session).catch(() => {});
    void room.disconnect();
    for (const [track, node] of tracks) {
      track.detach();
      node.remove();
    }
    tracks.clear();
    el('call').hidden = true;
    el('sound').hidden = true;
    el('welcome').hidden = false;
    el('welcome').querySelector('h1')!.textContent = message;
    el('welcome').querySelector('p')!.textContent = 'Close this tab or rejoin from your app.';
    el('status').textContent = 'Disconnected';
  }

  function subscribe(pub: RemoteTrackPublication) {
    const on =
      pub.source === Track.Source.Microphone
        ? !deaf
        : pub.source === Track.Source.Camera || watching.has(pub.trackSid);
    if (pub.isDesired !== on) pub.setSubscribed(on);
  }

  function render() {
    if (ended) return;
    el('sound').hidden = room.canPlaybackAudio;
    const people = [me, ...room.remoteParticipants.values()];
    el('count').textContent = people.length + ' in voice';
    const active = new Set<Track>();
    const rows = people.map((p) => {
      const row = document.createElement('article'),
        avatar = document.createElement('b');
      const label = document.createElement('div'),
        detail = document.createElement('small');
      const name = p.name || 'Guest';
      avatar.textContent = Array.from(name)[0].toUpperCase();
      label.textContent = name + (p === me ? ' (you)' : '');
      row.dataset.speaking = String(p.isSpeaking);
      detail.textContent =
        (p.isMicrophoneEnabled ? 'Mic on' : 'Muted') +
        (p.connectionQuality === 'unknown' ? '' : ' · ' + p.connectionQuality + ' connection');
      label.append(detail);
      row.append(avatar, label);
      if (p !== me) {
        const other = p as RemoteParticipant;
        const volume = document.createElement('input');
        volume.type = 'range';
        volume.min = '0';
        volume.max = '100';
        volume.value = String(levels.get(p.identity) ?? 100);
        volume.setAttribute('aria-label', name + ' volume');
        volume.oninput = () => {
          levels.set(p.identity, Number(volume.value));
          other.setVolume(Number(volume.value) / 100);
        };
        row.append(volume);
      }
      for (const pub of p.trackPublications.values()) {
        if (p !== me) {
          subscribe(pub as RemoteTrackPublication);
          if (pub.source === Track.Source.ScreenShare) {
            const watch = document.createElement('button'),
              sid = pub.trackSid;
            watch.textContent = watching.has(sid) ? 'Stop watching' : 'Watch screen';
            watch.onclick = () => {
              if (watching.has(sid)) watching.delete(sid);
              else watching.add(sid);
              render();
            };
            row.append(watch);
            if (!watching.has(sid)) continue;
          }
        }
        const track = pub.track;
        if (!track || pub.isMuted || (track.kind === Track.Kind.Audio && (p === me || deaf))) continue;
        active.add(track);
        if (tracks.has(track)) continue;
        if (track.kind === Track.Kind.Audio) {
          const audio = track.attach();
          audio.volume = (levels.get(p.identity) ?? 100) / 100;
          document.body.append(audio);
          tracks.set(track, audio);
        } else {
          const frame = document.createElement('figure'),
            caption = document.createElement('figcaption');
          const video = document.createElement('video');
          video.autoplay = true;
          video.muted = true;
          video.playsInline = true;
          video.controls = true;
          caption.textContent = name + (pub.source === Track.Source.ScreenShare ? ' · Screen' : ' · Camera');
          frame.append(video, caption);
          el('stage').append(frame);
          track.attach(video);
          tracks.set(track, frame);
        }
      }
      return row;
    });
    el('people').replaceChildren(...rows);
    for (const [track, node] of tracks)
      if (!active.has(track)) {
        track.detach();
        node.remove();
        tracks.delete(track);
      }
    const live = !muted && me.isMicrophoneEnabled;
    el('voiceControls').dataset.live = String(live && ptt.checked);
    toggle(
      'mic',
      live,
      ptt.checked
        ? locked
          ? 'Resume push to talk'
          : live
            ? 'Talking · Mute'
            : 'Mute push to talk'
        : muted
          ? 'Unmute'
          : 'Mute',
    );
    button('mic').disabled = deaf;
    toggle('deaf', deaf, deaf ? 'Undeafen' : 'Deafen');
    toggle('camera', me.isCameraEnabled, me.isCameraEnabled ? 'Stop camera' : 'Start camera');
    toggle('share', sharing, sharing ? 'Stop sharing' : 'Share screen');
    quality.disabled = sharing || shareBusy;
  }

  async function devices() {
    const list = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === 'audioinput' && d.label,
    );
    el('deviceLabel').hidden = !list.length;
    device.replaceChildren(...list.map((d) => new Option(d.label, d.deviceId)));
    device.value = room.getActiveDevice('audioinput') || 'default';
  }

  // Serialize device prompts and re-check the desired state after each await.
  async function syncMic() {
    if (changing || ended) return;
    changing = true;
    try {
      while (!ended && me.isMicrophoneEnabled === muted) {
        const enable = !muted;
        await me.setMicrophoneEnabled(enable);
        if (ended) {
          await me.setMicrophoneEnabled(false);
          break;
        }
        if (me.isMicrophoneEnabled !== enable) throw Error('Microphone did not change.');
        if (enable) void devices().catch(() => {});
      }
    } catch (e) {
      if (me.isMicrophoneEnabled) end('Microphone disconnected');
      muted = true;
      show(e);
    } finally {
      changing = false;
      render();
    }
  }

  function mic(off: boolean) {
    muted = off || deaf;
    if (muted) {
      const track = me.getTrackPublication(Track.Source.Microphone)?.track;
      if (track) track.mediaStreamTrack.enabled = false;
    }
    void syncMic();
  }
  function release() {
    if (!held) return;
    held = false;
    mic(true);
    controls.cue(false);
  }
  function silence() {
    if (held) release();
    else mic(true);
  }
  function toggleMute() {
    if (deaf || ended) return;
    if (ptt.checked) {
      locked = !locked;
      silence();
    } else mic(!muted);
    render();
  }
  function toggleDeaf() {
    deaf = !deaf;
    silence();
    render();
  }
  const controls = voiceControls({
    press() {
      if (!online || ended || !ptt.checked || deaf || locked || held) return;
      held = true;
      mic(false);
      controls.cue(true);
    },
    release,
    silence,
    toggleMute,
    toggleDeaf,
    mode() {
      locked = false;
      silence();
      render();
    },
  });
  button('mic').onclick = toggleMute;
  button('deaf').onclick = toggleDeaf;
  device.onchange = () => void room.switchActiveDevice('audioinput', device.value).catch(show);
  button('camera').hidden = !camera;
  button('camera').onclick = () => void me.setCameraEnabled(!me.isCameraEnabled).catch(show);
  button('sound').onclick = () => void room.startAudio().catch(show);
  button('leave').onclick = () => end('Call ended');
  window.addEventListener('pagehide', () => end('Call ended'));
  async function releaseShare() {
    sharing = false;
    render();
    try {
      await post('share', session, { enabled: false });
    } catch {
      end('Call ended');
    }
  }
  button('share').onclick = async () => {
    if (shareBusy || ended) return;
    shareBusy = true;
    button('share').disabled = true;
    el('error').textContent = '';
    let reserved = false;
    try {
      if (sharing) {
        await stopScreen(room);
        if (sharing) await releaseShare();
      } else {
        await publishScreen(room, premium && quality.value === 'hd', async () => {
          if (ended) throw Error('Call ended.');
          await post('share', session, { enabled: true });
          reserved = true;
          for (let i = 0; i < 50; i++) {
            if (me.permissions?.canPublishSources.includes(Track.sourceToProto(Track.Source.ScreenShare)))
              return;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw Error('Screen permission timed out.');
        });
        sharing = me.isScreenShareEnabled;
        if (!sharing) await releaseShare();
      }
    } catch (e) {
      if (reserved) await releaseShare();
      show(e);
    } finally {
      shareBusy = false;
      button('share').disabled = false;
      render();
    }
  };
  room.on(RoomEvent.LocalTrackUnpublished, (p) => {
    if (!ended && p.source === Track.Source.ScreenShare && sharing && !shareBusy) {
      shareBusy = true;
      button('share').disabled = true;
      void releaseShare().finally(() => {
        shareBusy = false;
        button('share').disabled = false;
        render();
      });
    }
    render();
  });
  room
    .on(RoomEvent.Disconnected, () => end('Call ended'))
    .on(RoomEvent.Reconnecting, () => {
      online = false;
      el('status').textContent = 'Reconnecting…';
      release();
    })
    .on(RoomEvent.Reconnected, () => {
      online = true;
      el('status').textContent = 'Connected';
      render();
    })
    .on(RoomEvent.TrackPublished, render)
    .on(RoomEvent.TrackUnpublished, (p) => {
      watching.delete(p.trackSid);
      render();
    })
    .on(RoomEvent.TrackSubscribed, render)
    .on(RoomEvent.TrackUnsubscribed, render)
    .on(RoomEvent.LocalTrackPublished, render)
    .on(RoomEvent.TrackMuted, render)
    .on(RoomEvent.TrackUnmuted, render)
    .on(RoomEvent.ParticipantConnected, render)
    .on(RoomEvent.ParticipantDisconnected, render)
    .on(RoomEvent.ActiveSpeakersChanged, () => {
      [me, ...room.remoteParticipants.values()].forEach((p, i) => {
        const row = el('people').children[i] as HTMLElement;
        if (row) row.dataset.speaking = String(p.isSpeaking);
      });
    })
    .on(RoomEvent.ConnectionQualityChanged, render)
    .on(RoomEvent.AudioPlaybackStatusChanged, () => {
      el('sound').hidden = room.canPlaybackAudio;
    });
  try {
    await room.connect(url, token, { autoSubscribe: false });
    if (ended) return;
    online = true;
    el('status').textContent = 'Connected';
    el('project').textContent = project;
    el('welcome').hidden = true;
    el('call').hidden = false;
    el('qualityLabel').hidden = !premium;
    el('plan').textContent = premium ? 'HD · Up to 1080p60' : 'Up to 720p30';
    controls.start();
    document.title = project + ' · Voice';
    button('share').hidden = !navigator.mediaDevices?.getDisplayMedia;
    render();
  } catch (e) {
    end('Connection failed');
    throw e;
  }
}
void start().catch((error) => {
  el('welcome').querySelector('h1')!.textContent = 'Could not join';
  el('welcome').querySelector('p')!.textContent = 'Return to your app to try again.';
  el('status').textContent = 'Disconnected';
  show(error);
});
