'use client';
import { useState } from 'react';
import AttentionAnswer from '../workspace/AttentionAnswer';
import { useWindowManager } from '@/hooks/os/useWindowManager';
import { spaceForRole } from '@/lib/os/shellNav';
import type { AttentionItem } from '@/lib/attention/types';
import { ago } from './useTeamWork';
import styles from './Teams.module.css';

/** A teammate's face: their initial on their team's color, with a red dot when something waits on you. */
export function Avatar({ name, role, need = false, size }: { name: string; role?: string; need?: boolean; size?: 'lg' }) {
  const color = spaceForRole(role)?.color ?? '#2c6b4b';
  return <span className={styles.av} data-need={need ? '1' : undefined} data-size={size} style={{ background: color }} aria-hidden>{name.trim()[0]?.toUpperCase() ?? '?'}</span>;
}

/** A request that waits on you, answered right here when it can be; otherwise one tap opens where it is answered. */
export function RequestCard({ item, role }: { item: AttentionItem; role?: string }) {
  const wm = useWindowManager();
  const [done, setDone] = useState('');
  if (done) return <div className={`${styles.card} ${styles.req}`} role="status"><p>{done}</p></div>;
  return <article className={`${styles.card} ${styles.req}`}>
    <div className="flex items-start gap-3"><Avatar name={item.employeeName} role={role} /><div className="min-w-0"><h3>{item.title}</h3>
      <div className={styles.meta}><span>{item.employeeName}</span><span className={styles.co}>{item.companyName}</span><span>{ago(item.since)}</span></div></div></div>
    {item.detail && <p>{item.detail}</p>}
    {item.answer ? <div className="-mx-4 -mb-3"><AttentionAnswer item={item} onAnswered={setDone} /></div>
      : <div><button type="button" className={`${styles.btn} ${styles.sm} ${styles.need}`} onClick={() => wm.open(item.moduleId, { payload: item.payload })}>Open and answer</button></div>}
  </article>;
}
