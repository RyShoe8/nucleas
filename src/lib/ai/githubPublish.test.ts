import { describe, expect, it } from 'vitest';
import { connectionStatus, projectRepositorySchema } from './githubPublish';

describe('projectRepositorySchema', () => {
  it('accepts a normalized GitHub binding', () => {
    expect(
      projectRepositorySchema.parse({
        owner: 'Acme-Org',
        repo: 'nucleas.app',
        defaultBranch: 'main',
      })
    ).toMatchObject({
      host: 'github',
      publishMode: 'pull_request',
      owner: 'Acme-Org',
      repo: 'nucleas.app',
    });
  });

  it.each([
    { owner: '' },
    { repo: 'bad repo' },
    { defaultBranch: '' },
    { publishMode: 'direct_push' },
    { host: 'gitlab' },
  ])('rejects invalid binding %o', (patch) => {
    expect(
      projectRepositorySchema.safeParse({
        owner: 'acme',
        repo: 'app',
        defaultBranch: 'main',
        ...patch,
      }).success
    ).toBe(false);
  });
});

describe('connectionStatus', () => {
  it('reports awaiting install without a binding', () => {
    expect(connectionStatus({ hasBinding: false })).toBe('awaiting_app_install');
  });
});
