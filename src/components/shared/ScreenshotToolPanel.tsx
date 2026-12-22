'use client';

import { useRef, useState } from 'react';
import Button from '@/components/ui/Button';
import MediaNameDialog from '@/components/shared/MediaNameDialog';
import MediaSaveDialog from '@/components/shared/MediaSaveDialog';
import ScreenshotRegionSelector from '@/components/shared/ScreenshotRegionSelector';
import ImagePreviewModal from '@/components/shared/ImagePreviewModal';
import { hasScreenCaptureApi } from '@/lib/capture/mobileCapture';
import { getScreenshotCaptureMode } from '@/lib/capture/mobileCapture';
import { useScreenshotUpload } from '@/hooks/useScreenshotUpload';
import type { IProject } from '@/lib/models/Project';
import type { MediaUploadTarget } from '@/lib/mediaUploadTarget';

interface ScreenshotToolPanelProps {
  target?: MediaUploadTarget | null;
  projects?: IProject[];
  allowAssignment?: boolean;
  uploadOnly?: boolean;
  downloadOnly?: boolean;
  description?: string;
  onUploaded?: (asset?: unknown) => void;
  onBack?: () => void;
  showBack?: boolean;
}

export default function ScreenshotToolPanel({
  target = null,
  projects = [],
  allowAssignment = false,
  uploadOnly: uploadOnlyProp = false,
  downloadOnly = false,
  description = downloadOnly
    ? 'Choose how to capture, then pick a tab or window in your browser’s share dialog.'
    : 'Capture a screen or upload an image to save as an asset.',
  onUploaded,
  onBack,
  showBack = false,
}: ScreenshotToolPanelProps) {
  const screenshotFileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const captureMode = getScreenshotCaptureMode();
  const uploadOnly = uploadOnlyProp || captureMode === 'upload-only';
  const screenCaptureSupported = hasScreenCaptureApi();
  const cameraCaptureSupported = captureMode === 'camera';
  const useSaveDialog = allowAssignment && !target && !downloadOnly;
  const showFileUpload = !downloadOnly;

  const {
    status,
    statusMessage: screenshotStatusMessage,
    errorMessage: screenshotErrorMessage,
    isBusy: screenshotBusy,
    isSelectingRegion,
    isNaming: screenshotNaming,
    suggestedName: screenshotSuggestedName,
    previewUrl: screenshotPreviewUrl,
    regionPreviewUrl,
    uploadFromFiles: screenshotUploadFromFiles,
    startCapture,
    confirmRegion,
    cancelRegionSelection,
    confirmName: screenshotConfirmName,
    downloadByName: screenshotDownloadByName,
    cancelNaming: screenshotCancelNaming,
    captureFromUrl,
  } = useScreenshotUpload(target, onUploaded);

  const [urlInput, setUrlInput] = useState('');
  const [showUrlInput, setShowUrlInput] = useState(false);

  const controlsDisabled = screenshotBusy || isSelectingRegion;

  const helperText =
    captureMode === 'screen'
      ? description
      : captureMode === 'camera'
        ? 'Take a photo with your camera or upload an image from your gallery.'
        : 'Screenshot capture is unavailable on this device. Upload an image instead.';

  return (
    <>
      <div className="space-y-3">
        <p className="text-sm text-text-secondary">{helperText}</p>
        {showFileUpload && (
          <>
            <input
              ref={screenshotFileInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              disabled={controlsDisabled}
              onChange={(e) => {
                const files = e.target.files ? Array.from(e.target.files) : [];
                e.target.value = '';
                if (files.length > 0) {
                  screenshotUploadFromFiles(files);
                }
              }}
            />
            {cameraCaptureSupported && (
              <input
                ref={cameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                disabled={controlsDisabled}
                onChange={(e) => {
                  const files = e.target.files ? Array.from(e.target.files) : [];
                  e.target.value = '';
                  if (files.length > 0) {
                    screenshotUploadFromFiles(files);
                  }
                }}
              />
            )}
          </>
        )}
        <div className="flex flex-col gap-2">
          {screenCaptureSupported && captureMode === 'screen' && (
            <>
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (!controlsDisabled) void startCapture('full');
                }}
                disabled={controlsDisabled}
              >
                {screenshotBusy && screenshotStatusMessage?.startsWith('Capturing')
                  ? screenshotStatusMessage
                  : 'Capture full window'}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (!controlsDisabled) void startCapture('region');
                }}
                disabled={controlsDisabled}
              >
                Select area
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  if (!controlsDisabled) setShowUrlInput(!showUrlInput);
                }}
                disabled={controlsDisabled}
              >
                Capture full page from URL
              </Button>
            </>
          )}

          {cameraCaptureSupported && (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                if (!controlsDisabled) cameraInputRef.current?.click();
              }}
              disabled={controlsDisabled}
            >
              Take photo
            </Button>
          )}

          {showUrlInput && (
            <div className="flex gap-2">
              <input
                type="url"
                placeholder="https://example.com"
                className="flex-1 bg-background-elevated border border-border rounded-lg px-3 py-1.5 text-sm outline-none focus:border-primary"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && urlInput.trim()) {
                    e.preventDefault();
                    void captureFromUrl(urlInput.trim());
                    setShowUrlInput(false);
                    setUrlInput('');
                  }
                }}
                disabled={controlsDisabled}
              />
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (urlInput.trim()) {
                    void captureFromUrl(urlInput.trim());
                    setShowUrlInput(false);
                    setUrlInput('');
                  }
                }}
                disabled={controlsDisabled || !urlInput.trim()}
              >
                Capture
              </Button>
            </div>
          )}

          {showFileUpload && (
            <Button
              type="button"
              variant={uploadOnly ? undefined : 'secondary'}
              size="sm"
              onClick={() => {
                if (!controlsDisabled) screenshotFileInputRef.current?.click();
              }}
              disabled={controlsDisabled}
            >
              {screenshotBusy && screenshotStatusMessage?.startsWith('Uploading')
                ? screenshotStatusMessage
                : 'Upload file'}
            </Button>
          )}
        </div>
        {screenshotStatusMessage && !screenshotBusy && (
          <p className="text-xs text-text-muted">{screenshotStatusMessage}</p>
        )}
        {screenshotErrorMessage && (
          <p className="text-xs text-error">{screenshotErrorMessage}</p>
        )}
        {showBack && onBack && (
          <Button type="button" variant="secondary" size="sm" onClick={onBack} disabled={controlsDisabled}>
            Back
          </Button>
        )}
      </div>

      {isSelectingRegion && regionPreviewUrl && (
        <ScreenshotRegionSelector
          imageUrl={regionPreviewUrl}
          onConfirm={(rect) => void confirmRegion(rect)}
          onCancel={cancelRegionSelection}
        />
      )}

      {screenshotNaming && screenshotPreviewUrl && !useSaveDialog && (
        <ImagePreviewModal
          mode="naming"
          isOpen
          onClose={() => {}}
          src={screenshotPreviewUrl}
          title="Screenshot preview"
        />
      )}
      {useSaveDialog ? (
        <MediaSaveDialog
          kind="screenshot"
          isOpen={screenshotNaming}
          defaultName={screenshotSuggestedName}
          previewUrl={screenshotPreviewUrl}
          projects={projects}
          saving={status === 'uploading'}
          onSave={(name, uploadTarget) => void screenshotConfirmName(name, uploadTarget)}
          onDownload={screenshotDownloadByName}
          onCancel={screenshotCancelNaming}
        />
      ) : (
        <MediaNameDialog
          kind="screenshot"
          isOpen={screenshotNaming}
          defaultName={screenshotSuggestedName}
          submitLabel={downloadOnly ? 'Download' : 'Upload'}
          onConfirm={(name) =>
            void (downloadOnly ? screenshotDownloadByName(name) : screenshotConfirmName(name))
          }
          onCancel={screenshotCancelNaming}
        />
      )}
    </>
  );
}
