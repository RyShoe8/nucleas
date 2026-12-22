import { isTouchMobileDevice } from '@/lib/capture/mobileCapture';

type CaptureStartFocusBehavior = 'focus-capturing-application' | 'focus-captured-surface' | 'no-focus-change';

interface CaptureControllerLike {
  setFocusBehavior(behavior: CaptureStartFocusBehavior): void;
}

type DisplayMediaOptionsWithController = DisplayMediaStreamOptions & {
  controller?: CaptureControllerLike;
  preferCurrentTab?: boolean;
};

function createCaptureController(): CaptureControllerLike | null {
  const CaptureControllerCtor = (globalThis as { CaptureController?: new () => CaptureControllerLike })
    .CaptureController;
  if (!CaptureControllerCtor) return null;
  try {
    return new CaptureControllerCtor();
  } catch {
    return null;
  }
}

/** Keep the capturing page focused after the user picks a tab or window to share. */
function keepCapturingPageFocused(
  controller: CaptureControllerLike | null,
  stream: MediaStream
): void {
  const videoTrack = stream.getVideoTracks()[0];
  const displaySurface = videoTrack?.getSettings().displaySurface;

  if (controller && (displaySurface === 'browser' || displaySurface === 'window')) {
    try {
      controller.setFocusBehavior('focus-capturing-application');
      return;
    } catch {
      // Monitor shares or focus behavior already finalized — fall through.
    }
  }

  if (typeof window !== 'undefined') {
    window.focus();
  }
}

/** Ask the person which tab, window or screen to share, and keep this page in front while they do. */
export async function requestDisplayStream(media: Pick<DisplayMediaStreamOptions, 'video' | 'audio'>): Promise<MediaStream> {
  const controller = createCaptureController();
  try {
    controller?.setFocusBehavior('focus-capturing-application');
  } catch {
    // Unsupported before getDisplayMedia in some browsers; tried again after selection.
  }
  const options: DisplayMediaOptionsWithController = { ...media, preferCurrentTab: isTouchMobileDevice(), ...(controller ? { controller } : {}) };
  const stream = await navigator.mediaDevices.getDisplayMedia(options);
  keepCapturingPageFocused(controller, stream);
  return stream;
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((track) => track.stop());
}
