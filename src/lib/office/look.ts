/** A character look from the office customizer: a few short named strings (style names or #colours) and a height. */
export type CharacterLook = Record<string, string | number>;
const KEYS = ['skin', 'hair', 'hairColor', 'eyes', 'body', 'top', 'topColor', 'bottom', 'pants', 'facial', 'glasses', 'extra', 'accColor', 'height'];

export function cleanLook(raw: unknown): CharacterLook | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: CharacterLook = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!KEYS.includes(k)) continue;
    if (k === 'height') { if (typeof v === 'number' && v >= 0.85 && v <= 1.15) out.height = Math.round(v * 100) / 100; continue; }
    if (typeof v === 'string' && /^(#[0-9a-f]{6}|[a-z]{1,20})$/i.test(v)) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}
