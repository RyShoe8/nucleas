'use client';

import { useClientReady } from '@/hooks/useClientReady';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Modal from '@/components/ui/Modal';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';

interface MediaNameDialogProps {
  kind: 'recording' | 'screenshot';
  isOpen: boolean;
  defaultName: string;
  submitLabel: string;
  busy?: boolean;
  onConfirm: (name: string) => void;
  onCancel: () => void;
}

/** Ask only for a name, for tools that already know where the recording or screenshot goes. */
export default function MediaNameDialog({
  kind,
  isOpen,
  defaultName,
  submitLabel,
  busy = false,
  onConfirm,
  onCancel,
}: MediaNameDialogProps) {
  const [name, setName] = useState(defaultName);
  const mounted = useClientReady();

  const [previous, setPrevious] = useState({ isOpen, defaultName });
  if (previous.isOpen !== isOpen || previous.defaultName !== defaultName) {
    setPrevious({ isOpen, defaultName });
    if (isOpen) setName(defaultName);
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

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (trimmed) {
      onConfirm(trimmed);
    }
  };

  if (!mounted || !isOpen) return null;

  return createPortal(
    <Modal isOpen={isOpen} onClose={busy ? () => {} : onCancel} title={`Name ${kind}`} maxWidth="sm" stackAboveLightbox>
      <form onSubmit={handleSubmit} className="space-y-4">
        <Input
          label="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={kind === 'recording' ? 'Recording' : 'Screenshot'}
          autoFocus
          disabled={busy}
        />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" disabled={!name.trim() || busy}>
            {submitLabel}
          </Button>
        </div>
      </form>
    </Modal>,
    document.body
  );
}
