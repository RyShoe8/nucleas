'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Button from '@/components/ui/Button';
import {
  postRecordingPopoutMessage,
  subscribeRecordingPopoutMessages,
  type RecordingPopoutPhase,
} from '@/lib/recordings/recordingPopoutSync';
import { formatElapsed } from '@/lib/utils/format';

function RecordingControlsContent() {
  const searchParams = useSearchParams();
  const isPopout = searchParams?.get('popout') === '1';
  const [phase, setPhase] = useState<RecordingPopoutPhase>('armed');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [stabilizeSeconds, setStabilizeSeconds] = useState(0);
  const [finalizing, setFinalizing] = useState(false);

  useEffect(() => {
    if (!isPopout) return;

    postRecordingPopoutMessage({ type: 'ready' });

    const unsubscribe = subscribeRecordingPopoutMessages((message) => {
      if (message.type === 'state') {
        setPhase(message.phase);
        setElapsedSeconds(message.elapsedSeconds);
        setStabilizeSeconds(message.stabilizeSeconds ?? 0);
      }
    });

    const onBeforeUnload = () => {
      postRecordingPopoutMessage({ type: 'closed' });
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', onBeforeUnload);
      unsubscribe();
    };
  }, [isPopout]);

  const handlePrimaryAction = () => {
    if (finalizing) return;

    if (phase === 'stabilizing') {
      postRecordingPopoutMessage({ type: 'skip_stabilize' });
      return;
    }

    if (phase === 'armed') {
      postRecordingPopoutMessage({ type: 'start' });
      return;
    }

    setFinalizing(true);
    postRecordingPopoutMessage({ type: 'stop' });
  };

  if (!isPopout) {
    return (
      <div className="h-dvh overflow-hidden flex items-center justify-center bg-white text-gray-700 text-sm p-4">
        Open recording controls from the Create menu while recording.
      </div>
    );
  }

  const isRecording = phase === 'recording';
  const isStabilizing = phase === 'stabilizing';

  const primaryLabel = finalizing
    ? 'Finalizing…'
    : isStabilizing
      ? 'Ready to record'
      : isRecording
        ? 'Stop'
        : 'Start';

  const statusLabel = finalizing
    ? 'Finalizing…'
    : isStabilizing
      ? `Stabilizing… ${stabilizeSeconds}s`
      : isRecording
        ? 'Recording'
        : 'Ready';

  return (
    <div className="h-dvh overflow-hidden bg-white flex items-center justify-center px-3">
      <div className="flex items-center gap-3 w-full max-w-[320px]">
        <span className="flex items-center gap-2 text-sm font-medium text-gray-900 shrink-0">
          {isRecording && (
            <span
              className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-red-500"
              aria-hidden
            />
          )}
          {statusLabel}
        </span>
        {!isStabilizing && (
          <span className="font-mono text-sm text-gray-600 tabular-nums flex-1 text-center">
            {formatElapsed(elapsedSeconds)}
          </span>
        )}
        <Button type="button" size="sm" onClick={handlePrimaryAction} disabled={finalizing}>
          {primaryLabel}
        </Button>
      </div>
    </div>
  );
}

export default function RecordingControlsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-dvh overflow-hidden flex items-center justify-center bg-white text-gray-600 text-sm">
          Loading…
        </div>
      }
    >
      <RecordingControlsContent />
    </Suspense>
  );
}
