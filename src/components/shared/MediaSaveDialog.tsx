'use client';

import { useClientReady } from '@/hooks/useClientReady';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import Select from '@/components/ui/Select';
import type { IProject } from '@/lib/models/Project';
import type { MediaUploadTarget } from '@/lib/mediaUploadTarget';

interface MediaSaveDialogProps {
  kind: 'recording' | 'screenshot';
  isOpen: boolean;
  defaultName: string;
  previewUrl: string | null;
  projects: IProject[];
  onSave: (name: string, target: MediaUploadTarget | null) => void;
  onDownload: (name: string) => void;
  onCancel: () => void;
  saving?: boolean;
  /** Recordings only: the video is still being prepared. */
  processing?: boolean;
  /** Anything to say above the form, such as a microphone warning. */
  children?: ReactNode;
}

/** Name a recording or screenshot, pick where it belongs, then save or download it. */
export default function MediaSaveDialog({
  kind,
  isOpen,
  defaultName,
  previewUrl,
  projects,
  onSave,
  onDownload,
  onCancel,
  saving = false,
  processing = false,
  children,
}: MediaSaveDialogProps) {
  const [name, setName] = useState(defaultName);
  const [projectId, setProjectId] = useState('');
  const [taskId, setTaskId] = useState('');
  const mounted = useClientReady();
  const busy = saving || processing;

  const [previous, setPrevious] = useState({ isOpen, defaultName });
  if (previous.isOpen !== isOpen || previous.defaultName !== defaultName) {
    setPrevious({ isOpen, defaultName });
    if (isOpen) {
      setName(defaultName);
      setProjectId('');
      setTaskId('');
    }
  }

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) {
        e.stopImmediatePropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onCancel, busy]);

  const selectedProject = useMemo(
    () => projects.find((p) => p._id.toString() === projectId),
    [projects, projectId]
  );

  const taskOptions = useMemo(() => {
    const tasks = selectedProject?.tasks ?? [];
    return [
      { value: '', label: 'No task' },
      ...tasks.map((task, index) => ({
        value: task._id?.toString() ?? String(index),
        label: task.name || `Task ${index + 1}`,
      })),
    ];
  }, [selectedProject]);

  const projectOptions = useMemo(
    () => [
      { value: '', label: 'No project' },
      ...projects.map((p) => ({ value: p._id.toString(), label: p.name })),
    ],
    [projects]
  );

  const buildTarget = (): MediaUploadTarget | null => {
    if (!projectId) return null;
    if (taskId) {
      return { entityType: 'projectTask', entityId: projectId, taskId };
    }
    return { entityType: 'project', entityId: projectId };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed) onSave(trimmed, buildTarget());
  };

  if (!mounted || !isOpen) return null;

  return createPortal(
    <Modal
      isOpen={isOpen}
      onClose={busy ? () => {} : onCancel}
      title={`Save ${kind}`}
      maxWidth="sm"
      stackAboveLightbox
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {previewUrl && (
          <div className="rounded-lg border border-border overflow-hidden bg-background-elevated">
            {kind === 'recording' ? (
              <video src={previewUrl} controls className="w-full max-h-48 bg-black" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt="Screenshot preview" className="w-full max-h-40 object-contain" />
            )}
          </div>
        )}
        {children}
        <Input
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={kind === 'recording' ? 'Recording' : 'Screenshot'}
          autoFocus
          disabled={busy}
        />
        <Select
          label="Project (optional)"
          value={projectId}
          onChange={(e) => {
            setProjectId(e.target.value);
            setTaskId('');
          }}
          options={projectOptions}
          disabled={busy}
        />
        {projectId && (
          <Select
            label="Task (optional)"
            value={taskId}
            onChange={(e) => setTaskId(e.target.value)}
            options={taskOptions}
            disabled={busy}
          />
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={!name.trim() || !previewUrl || busy}
            onClick={() => {
              const trimmed = name.trim();
              if (trimmed) onDownload(trimmed);
            }}
          >
            Download
          </Button>
          <Button type="submit" disabled={!name.trim() || busy}>
            {processing ? 'Processing…' : saving ? (kind === 'recording' ? 'Uploading…' : 'Saving…') : 'Save to Nucleas'}
          </Button>
        </div>
      </form>
    </Modal>,
    document.body
  );
}
