import type {ProductionOptions} from './productionContract';
export type BumperPart = 'intro' | 'outro';
export const bumperName = (part:BumperPart, aspect:ProductionOptions['aspect']) =>
  `playbound-v1-${part}-${aspect}.mp4`;

// Saved edits can reference only these versioned, bundled assets.
export function isBundledBumper(path:string) {
  return /^(?:\/files\/|\/)?playbound-v1-(intro|outro)-(landscape|portrait|square)\.mp4$/.test(path);
}

export function savedBumpers(source:string) {
  return source.match(/\bplaybound-v1-(?:intro|outro)-(?:landscape|portrait|square)\.mp4\b/g) ?? [];
}
