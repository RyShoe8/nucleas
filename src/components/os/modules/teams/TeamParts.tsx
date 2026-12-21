'use client';
import { spaceForRole } from '@/lib/os/shellNav';
import styles from './Teams.module.css';

/** A teammate's face: their initial on their team's color, with a red dot when something waits on you. */
export function Avatar({ name, role, need = false, size }: { name: string; role?: string; need?: boolean; size?: 'lg' }) {
  const color = spaceForRole(role)?.color ?? '#2c6b4b';
  return <span className={styles.av} data-need={need ? '1' : undefined} data-size={size} style={{ background: color }} aria-hidden>{name.trim()[0]?.toUpperCase() ?? '?'}</span>;
}
