import { Room, Track, type LocalTrack } from 'livekit-client';

// One set of capture and publication defaults for Meetings and external apps.
export function mediaRoom(highQuality: boolean, adaptiveStream = false) {
  return new Room({
    dynacast: true,
    adaptiveStream,
    audioCaptureDefaults: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    videoCaptureDefaults: { resolution: { width: 640, height: 360, frameRate: 24 } },
    publishDefaults: {
      dtx: true,
      red: true,
      simulcast: true,
      audioPreset: { maxBitrate: highQuality ? 64000 : 32000 },
    },
  });
}

export const screenProfile = (hd: boolean) =>
  hd
    ? { width: 1920, height: 1080, frameRate: 60, maxBitrate: 6000000 }
    : { width: 1280, height: 720, frameRate: 30, maxBitrate: 3000000 };

// Capture first. The browser requires a user gesture. No frames reach the SFU
// until the application has reserved a share and the SFU confirms the grant.
export async function publishScreen(room: Room, hd: boolean, reserve: () => Promise<void>) {
  const { width, height, frameRate, maxBitrate } = screenProfile(hd);
  const participant = room.localParticipant;
  const tracks = await participant.createScreenTracks({
    audio: false,
    selfBrowserSurface: 'exclude',
    systemAudio: 'exclude',
    resolution: { width, height, frameRate },
    contentHint: 'motion',
  });
  const track = tracks[0];
  try {
    await track.mediaStreamTrack.applyConstraints({
      width: { max: width },
      height: { max: height },
      frameRate: { max: frameRate },
    });
    await reserve();
    if (track.mediaStreamTrack.readyState !== 'live' || room.state !== 'connected')
      throw Error('Sharing cancelled.');
    await participant.publishTrack(track, {
      source: Track.Source.ScreenShare,
      screenShareEncoding: { maxBitrate, maxFramerate: frameRate },
      degradationPreference: 'balanced',
      simulcast: true,
    });
  } catch (error) {
    tracks.forEach((t: LocalTrack) => t.stop());
    throw error;
  }
}

export async function stopScreen(room: Room) {
  const track = room.localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track;
  if (track) {
    track.stop();
    await room.localParticipant.unpublishTrack(track);
  }
}
