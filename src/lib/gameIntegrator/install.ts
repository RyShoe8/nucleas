/**
 * One-click install from a GitHub release, settled in code: the latest release's
 * assets are read from the GitHub API and matched per platform. Nothing here is
 * a model's guess. The recipe still needs a launcher install check before it
 * counts as live, so the step is reported as unverified.
 */
export interface ReleaseAsset { name: string; browser_download_url?: string }

const OS_HINTS = {
  windows: /(win(dows)?(32|64)?|x64|\.exe$|\.msi$)/i,
  macos: /(mac(os)?|osx|darwin|\.dmg$|universal)/i,
  linux: /(linux|\.appimage$|\.tar\.(gz|xz)$|\.deb$)/i,
} as const;
const SKIP = /(source|src|symbols|debug|pdb|sha256|checksum|\.sig$|\.asc$|\.txt$|\.json$|arm64|aarch64|android|\.apk$)/i;

/** Turn one asset name into a pattern that survives the next release: version numbers become \d+. */
export function assetPattern(name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `^${escaped.replace(/\d+(?:\\\.\d+)*/g, '\\d+(?:\\.\\d+)*')}$`;
}

export function pickAsset(assets: ReleaseAsset[], os: keyof typeof OS_HINTS): ReleaseAsset | null {
  const usable = assets.filter((a) => !SKIP.test(a.name));
  const isWin = (n: string) => /(^|[^a-z])win(dows)?(32|64)?([^a-z]|$)|\.exe$|\.msi$/i.test(n);
  const isMac = (n: string) => OS_HINTS.macos.test(n);
  const isLinux = (n: string) => OS_HINTS.linux.test(n);
  const matches = usable.filter((a) => {
    const n = a.name;
    if (os === 'windows') return OS_HINTS.windows.test(n) && !isMac(n) && !isLinux(n);
    if (os === 'macos') return isMac(n) && !isLinux(n) && !isWin(n);
    return isLinux(n) && !isMac(n) && !isWin(n);
  });
  const preferred = os === 'windows'
    ? matches.find((a) => /\.zip$/i.test(a.name)) ?? matches.find((a) => /\.(exe|msi)$/i.test(a.name))
    : os === 'macos' ? matches.find((a) => /\.(zip|dmg)$/i.test(a.name)) : matches.find((a) => /\.(appimage|tar\.gz|zip)$/i.test(a.name));
  return preferred ?? null;
}

export interface GithubRecipe {
  recipe: Record<string, unknown>;
  platforms: string[];
  detail: string;
}

export function githubRecipe(repo: string, release: { tag_name?: string; assets?: ReleaseAsset[] } | null): GithubRecipe | null {
  const assets = release?.assets ?? [];
  const win = pickAsset(assets, 'windows');
  if (!win) return null;
  const mac = pickAsset(assets, 'macos');
  const linux = pickAsset(assets, 'linux');
  const installer = /\.(exe|msi)$/i.test(win.name);
  const recipe: Record<string, unknown> = {
    enabled: true,
    kind: installer ? 'github-installer' : 'github-zip',
    repo,
    assetPattern: assetPattern(win.name),
    ...(mac ? { assetPatternMac: assetPattern(mac.name) } : {}),
    ...(linux ? { assetPatternLinux: assetPattern(linux.name) } : {}),
    versionLabel: release?.tag_name ?? undefined,
    note: 'Recipe from the latest GitHub release by the Game integrator; run a launcher install check before publishing.',
  };
  const platforms = ['Windows', ...(mac ? ['macOS'] : []), ...(linux ? ['Linux'] : [])];
  return { recipe, platforms, detail: `GitHub release ${release?.tag_name ?? ''}: ${[win, mac, linux].filter(Boolean).map((a) => a!.name).join(', ')}`.trim() };
}

export function parseGithubRepo(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const m = value.trim().match(/^(?:https?:\/\/github\.com\/)?([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
  return m ? m[1] : null;
}
