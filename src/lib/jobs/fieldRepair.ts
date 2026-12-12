type Path = (number | string)[];
type Issue = { path: Path; message: string };

function container(value: unknown): value is Record<string | number, unknown> {
  return typeof value === 'object' && value !== null;
}

// Both inputs are parsed JSON. Only allow schema-reported paths to change.
export function fieldRepair(draft: unknown, issues: Issue[]) {
  if (!container(draft) || !issues.length || issues.some(i => !i.path.length)) return null;
  const allowed = issues.map(i => i.path);
  if (allowed.some(path => path.some(key => ['__proto__', 'prototype', 'constructor'].includes(String(key))))) return null;
  return {
    prompt: 'Return a JSON object with corrections at these same field paths. Existing valid fields are retained. ' +
      JSON.stringify(issues.map(i => ({ path: i.path, reason: i.message }))),
    merge(reply: unknown) {
      const result = structuredClone(draft);
      for (const path of allowed) {
        let target: unknown = result;
        let source: unknown = reply;
        for (const [index, key] of path.entries()) {
          if (!container(target) || !container(source) || !Object.hasOwn(source, key)) break;
          if (index === path.length - 1) target[key] = source[key];
          else if (!Object.hasOwn(target, key)) break;
          target = target[key];
          source = source[key];
        }
      }
      return result;
    },
  };
}
