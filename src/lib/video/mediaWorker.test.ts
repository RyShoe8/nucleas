import { describe, expect, it } from 'vitest';
import { mediaWorkerConfig } from './mediaWorker';

describe('mediaWorkerConfig', () => {
  it('uses the browser worker when no video worker is set', () => {
    expect(mediaWorkerConfig({ NUCLEAS_BROWSER_WORKER_URL: 'https://browser.example/', NUCLEAS_BROWSER_WORKER_SECRET: 's1' })).toEqual({ url: 'https://browser.example', secret: 's1', dedicated: false });
  });
  it('prefers the video-only worker with its own secret', () => {
    expect(mediaWorkerConfig({ NUCLEAS_BROWSER_WORKER_URL: 'https://browser.example', NUCLEAS_BROWSER_WORKER_SECRET: 's1', NUCLEAS_VIDEO_WORKER_URL: 'https://video.example', NUCLEAS_VIDEO_WORKER_SECRET: 's2' })).toEqual({ url: 'https://video.example', secret: 's2', dedicated: true });
  });
  it('never sends the browser secret to the video worker', () => {
    expect(mediaWorkerConfig({ NUCLEAS_BROWSER_WORKER_URL: 'https://browser.example', NUCLEAS_BROWSER_WORKER_SECRET: 's1', NUCLEAS_VIDEO_WORKER_URL: 'https://video.example' })).toBeNull();
  });
  it('is null when nothing is configured', () => {
    expect(mediaWorkerConfig({})).toBeNull();
  });
});
