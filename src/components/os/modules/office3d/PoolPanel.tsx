'use client';

import { useEffect, useRef } from 'react';
import OfficeRecreation, { RealPool } from '../office/OfficeRecreation';
import { useSharedOffice } from '../office/useSharedOffice';
import styles from './Office3D.module.css';

export default function PoolPanel({ onClose }: { onClose: () => void }) {
  const shared = useSharedOffice();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    close.current?.focus();
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);

  return <div className={styles.poolShade} onClick={event => {
    if (event.target === event.currentTarget) onClose();
  }} onKeyDown={event => {
    if (event.key === 'Escape') { event.stopPropagation(); onClose(); }
  }}>
    <section className={styles.poolPanel} role="dialog" aria-label="Office pool">
      <header className="flex items-center justify-between">
        <h2 className="font-semibold">Office pool</h2>
        <button type="button" ref={close} aria-label="Close pool" onClick={onClose}>Close</button>
      </header>
      {shared.error && <p role="alert" className="text-sm">{shared.error}</p>}
      {shared.frame?.snapshot.scene.recreation
        ? <OfficeRecreation amenity="pool" shared={shared} motion={!window.matchMedia('(prefers-reduced-motion: reduce)').matches} />
        : <>
          {!shared.error && <p role="status">Loading the shared table…</p>}
          <RealPool />
        </>}
    </section>
  </div>;
}
